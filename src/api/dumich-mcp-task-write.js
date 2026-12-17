import {createHash,randomUUID} from "node:crypto";
import {readChatgptAccess} from "./chatgpt-access.js";
import {createPostgresTaskBoardRepository} from "../core/postgres-task-board-repository.js";
import {createConnectRuntime} from "../integrations/connect-runtime.js";
import {createGoogleConnect} from "../integrations/connect-google.js";
const uuid=s=>typeof s==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const hash=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const hex=s=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
const str=(s,n)=>typeof s==="string"&&s.trim().length>0&&s.length<=n&&!/[\x00-\x1f]/.test(s);
const date=s=>typeof s==="string"&&/^20\d{2}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const time=s=>typeof s==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const fail=code=>Object.assign(Error(code),{code});
const id={type:"string",format:"uuid"},day={type:"string",format:"date"},tm={type:"string",pattern:"^([01][0-9]|2[0-3]):[0-5][0-9]$"},priority={type:"string",enum:["normal","high","critical"]},confirm={type:"boolean",description:"true только после явного подтверждения пользователем точного содержания операции"};
const fields={objectId:id,boardId:id,title:{type:"string",maxLength:200},dueDate:day,dueTime:tm,criterion:{type:"string",maxLength:500},priority,confirm};
export const taskWriteSpecs=[
 ["dumich_create_task","Создаёт задачу в выбранной доске после явного подтверждения пользователя. requestId — стабильный UUID для безопасного повтора. assigneeId опционален: без него ответственным будет руководитель. Не отправляет Telegram.",{...fields,requestId:id,assigneeId:{type:"string",maxLength:256}},["objectId","boardId","title","dueDate","criterion","priority","confirm","requestId"]],
 ["dumich_update_task","Изменяет название и срок задачи с сохранённым планом, не меняет статус или исполнителя. Только текущая ревизия и задача без отправки в Telegram. Запросите подтверждение пользователя.",{...fields,taskId:id,revision:{type:"integer",minimum:0}},["objectId","boardId","taskId","revision","title","dueDate","criterion","priority","confirm"]],
 ["dumich_calendar_sync","Импорт выбранных рабочих событий из разрешённого Google Calendar. preview показывает снимок и доступные доски. apply требует digest снимка, явно выбранных событий/досок и подтверждения пользователя. Не пишет в Google, не удаляет и не отправляет задачи.",{phase:{type:"string",enum:["preview","apply"]},objectId:id,connectionId:id,revision:{type:"integer",minimum:1},alias:{type:"string",pattern:"^[a-z0-9_-]{1,36}$"},snapshot:{type:"string",pattern:"^[0-9a-f]{64}$"},mappings:{type:"array",maxItems:50,items:{type:"object",additionalProperties:false,properties:{eventKey:{type:"string",pattern:"^[0-9a-f]{64}$"},objectId:id,boardId:id},required:["eventKey","objectId","boardId"]}},confirm},["phase","objectId","connectionId","revision","alias"]]
];
const spec=new Map(taskWriteSpecs.map(x=>[x[0],x]));
export function validateTaskWrite(name,args){
 const s=spec.get(name);
 if(!s||!args||typeof args!=="object"||Array.isArray(args)||Object.keys(args).some(k=>!Object.hasOwn(s[2],k))||s[3].some(k=>!Object.hasOwn(args,k))||!uuid(args.objectId))throw fail("invalid_arguments");
 if(name==="dumich_calendar_sync"){
  if(!["preview","apply"].includes(args.phase)||!uuid(args.connectionId)||!Number.isSafeInteger(args.revision)||args.revision<1||typeof args.alias!=="string"||!/^[a-z0-9_-]{1,36}$/.test(args.alias))throw fail("invalid_arguments");
  if(args.phase==="preview"){if(args.snapshot!==undefined||args.mappings!==undefined||args.confirm!==undefined)throw fail("invalid_arguments");}
  else if(args.confirm!==true||!hex(args.snapshot)||!Array.isArray(args.mappings)||args.mappings.length<1||args.mappings.length>50||args.mappings.some(m=>!m||Array.isArray(m)||Object.keys(m).length!==3||!hex(m.eventKey)||!uuid(m.objectId)||!uuid(m.boardId))||new Set(args.mappings.map(m=>m.eventKey)).size!==args.mappings.length)throw fail("invalid_arguments");
 }else{
  if(args.confirm!==true||!uuid(args.boardId)||!str(args.title,200)||!date(args.dueDate)||args.dueTime!==undefined&&!time(args.dueTime)||!str(args.criterion,500)||!["normal","high","critical"].includes(args.priority))throw fail("invalid_arguments");
  if(name==="dumich_create_task"&&(!uuid(args.requestId)||args.assigneeId!==undefined&&!str(args.assigneeId,256)))throw fail("invalid_arguments");
  if(name==="dumich_update_task"&&(!uuid(args.taskId)||!Number.isSafeInteger(args.revision)||args.revision<0))throw fail("invalid_arguments");
 }
 return args;
}
const permitted=(g,calendar)=>g&&["tasks","tasks_write",...(calendar?["calendar_sync","integrations"]:[])].every(s=>g.sections.includes(s));
async function tx(pool,actor,stillLinked,work){
 if(typeof stillLinked!=="function"||!await stillLinked())throw fail("forbidden");
 const c=await pool.connect();let discard;
 try{await c.query("BEGIN");await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
  const r=await work(c);if(!await stillLinked())throw fail("forbidden");await c.query("COMMIT");return r;
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
}
const write=(c,o,b,op,k,rev,key,title,day,tm,crit,prio,assigned,cal)=>c.query("SELECT dumich_tasks.mcp_write_task($1::uuid,$2::uuid,$3,$4::uuid,$5::bigint,$6,$7,$8::date,$9,$10,$11,$12,$13::jsonb) AS result",[o,b,op,k,rev,key,title,day,tm,crit,prio,assigned,cal?JSON.stringify(cal):null]).then(r=>r.rows[0]?.result);
function eventDeadline(e){
 if(e.allDay){const d=new Date(Date.parse(e.to)-86400000).toISOString().slice(0,10);if(!date(d))throw fail("invalid_event");return {day:d,tm:null};}
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(e.to));
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));const day=p.year+"-"+p.month+"-"+p.day,tm=p.hour+":"+p.minute;if(!date(day)||!time(tm))throw fail("invalid_event");return {day,tm};
}
export async function runTaskWrite({name,args,actor,pool,env,stillLinked,googleFactory=createGoogleConnect,runtimeFactory=createConnectRuntime}){
 if(actor?.role!=="owner"||env.DUMICH_DEPLOYMENT_ENV!=="dev"||env.DUMICH_MCP_TASK_WRITE_ENABLED!=="true"||typeof stillLinked!=="function"||!await stillLinked())throw fail("forbidden");
 args=validateTaskWrite(name,args);
 const grants=new Map((await readChatgptAccess(pool,actor)).map(g=>[g.objectId.toLowerCase(),g]));
 const o=args.objectId.toLowerCase(),calendar=name==="dumich_calendar_sync";
 if(!permitted(grants.get(o),calendar))throw fail("forbidden");
 if(!calendar){
  const create=name==="dumich_create_task",key=create?"decision."+hash(["mcp-task-v1",actor.tenantId,actor.id,args.requestId.toLowerCase()]):null;
  return tx(pool,actor,stillLinked,c=>write(c,o,args.boardId.toLowerCase(),create?"create":"update",create?randomUUID():args.taskId.toLowerCase(),create?null:args.revision,key,args.title.trim(),args.dueDate,args.dueTime??null,args.criterion.trim(),args.priority,create?(args.assigneeId??actor.id):null,null));
 }
 const runtime=runtimeFactory({pool,actor,env});
 // The source connection must belong to the explicitly authorized source object.
 await runtime.withActiveConnection(args.connectionId,"google_calendar",async({row})=>{if(row.tenant_id!==actor.tenantId||row.object_id!==o||Number(row.revision)!==args.revision)throw fail("forbidden");});
 const selected=await googleFactory({pool,actor,env}).workspace(runtime,args.connectionId,{provider:"google_calendar",revision:args.revision,alias:args.alias,confirm:true,content:false});
 if(selected.provider!=="google_calendar"||selected.truncated||!Array.isArray(selected.items)||selected.items.length>500)throw fail("source_incomplete");
 const events=selected.items.map(e=>{if(!hex(e.eventKey)||!str(e.title,140)||typeof e.allDay!=="boolean"||!Number.isFinite(Date.parse(e.from))||!Number.isFinite(Date.parse(e.to))||Date.parse(e.from)>=Date.parse(e.to))throw fail("invalid_event");return {eventKey:e.eventKey,title:e.title,from:e.from,to:e.to,allDay:e.allDay,recurring:e.recurring===true};}).sort((a,b)=>a.eventKey.localeCompare(b.eventKey));
 if(new Set(events.map(e=>e.eventKey)).size!==events.length)throw fail("source_incomplete");
 const boards=(await createPostgresTaskBoardRepository({pool,actor}).list()).filter(b=>b.role==="owner"&&b.objectId&&permitted(grants.get(b.objectId.toLowerCase()),true)).map(b=>({boardId:b.id,objectId:b.objectId,title:b.title})).sort((a,b)=>a.boardId.localeCompare(b.boardId));
 const snapshot=hash(["calendar-preview-v1",actor.tenantId,actor.id,o,args.connectionId,args.revision,args.alias,events,boards]);
 if(!await stillLinked())throw fail("forbidden");
 if(args.phase==="preview")return {status:"preview",snapshot,events,boards,message:"Выберите только рабочие события и сопоставьте каждое с разрешённой доской. Ничего не создано."};
 if(args.snapshot!==snapshot)throw fail("snapshot_changed");
 const items=args.mappings.map(m=>{const e=events.find(x=>x.eventKey===m.eventKey),b=boards.find(x=>x.boardId===m.boardId.toLowerCase()&&x.objectId===m.objectId.toLowerCase());if(!e||!b)throw fail("forbidden");return {e,b};}).sort((a,b)=>a.e.eventKey.localeCompare(b.e.eventKey));
 return tx(pool,actor,stillLinked,async c=>{
  await c.query("SELECT dumich_business.require_task_write($1::uuid,true)",[o]);
  const results=[];
  for(const {e,b} of items){const {day,tm}=eventDeadline(e);const key="decision."+hash(["calendar-event-v1",actor.tenantId,e.eventKey]);
   const result=await write(c,b.objectId,b.boardId,"calendar",randomUUID(),null,key,e.title,day,tm,"Проверить выполнение рабочего мероприятия по Google Calendar.","normal",actor.id,e);
   if(!result||result.status==="conflict")throw fail("task_conflict");
   results.push({eventKey:e.eventKey,objectId:b.objectId,boardId:b.boardId,...result});
  }
  return {status:"applied",results,message:"События не удаляются при отсутствии в новом снимке. Задачи не отправляются в Telegram."};
 });
}
