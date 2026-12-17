import {randomUUID} from "node:crypto";
import {readChatgptAccess} from "./chatgpt-access.js";
import {createOrganizationRepository} from "../core/postgres-organization-repository.js";
import {createPostgresTaskBoardRepository} from "../core/postgres-task-board-repository.js";
import {createPostgresDocumentRepository} from "../core/security/postgres-document-repository.js";
import {createConnectRuntime} from "../integrations/connect-runtime.js";
import {BUSINESS_MODULES,validBusinessId,validBusinessDate,businessMetrics} from "../../frontend/business-workspaces.js";

export const BUSINESS_READ_SCOPE="dumich.business.read";
export function hasBusinessReadScope(claims){
 const scope=typeof claims?.scope==="string"?claims.scope.split(/\s+/):[];
 const scp=Array.isArray(claims?.scp)?claims.scp:[];
 return scope.includes(BUSINESS_READ_SCOPE)||scp.includes(BUSINESS_READ_SCOPE);
}
const id={type:"string",description:"Номер объекта из dumich_business_list",pattern:"^[0-9a-fA-F-]{36}$"};
const date={type:"string",description:"Дата в формате ГГГГ-ММ-ДД",format:"date"};
const period={objectId:id,start:date,end:date};
const periodKeys=["objectId","start","end"];
const journalSpecs=[
 ["finance","Финансовые показатели по сохранённым дневным записям. Без автоматического запроса iiko."],
 ["operations","Операционные записи, категории и приоритеты."],
 ["people","Обезличенные показатели численности и рабочих часов."],
 ["guests","Обезличенные дневные показатели гостей; уникальные гости за разные дни не складываются."],
 ["marketing","Подтверждённые расходы и результаты рекламы."],
 ["audits","Результаты проверок и уровень риска."],
 ["communications","Количество записей внутренней передачи смен, без текста сообщений."]
];
export const businessSpecs=[
 ["dumich_remarked_analytics","Исторические агрегаты ReMarked: RFM, выручка на гостя за период, удержание и покрытие.",period,periodKeys],
 ["dumich_business_list","Список доступных предприятий организации.",{},[]],
 ["dumich_business_profile","Карточка выбранного предприятия.",{objectId:id},["objectId"]],
 ...journalSpecs.map(([m,d])=>["dumich_"+m,d,period,periodKeys]),
 ["dumich_prepare_telegram_task","Подготовить черновик поручения для ручного подтверждения в Graphite. Не создаёт задачу и не отправляет сообщение.",{objectId:id,boardId:id,title:{type:"string",maxLength:200},criterion:{type:"string",maxLength:500},dueDate:date,priority:{type:"string",enum:["normal","high","critical"]}},["objectId","boardId","title","criterion","dueDate","priority"]],
 ["dumich_tasks","Доски, открытые поручения, сроки, просрочки, явные приоритеты и обезличенная загрузка по количеству задач выбранного объекта. Только доски с действующим членством; это срез, не оценка производительности или отчёт за прошлые сутки.",{objectId:id},["objectId"]],
 ["dumich_daily_report","Предварительный отчёт директору на текущую дату объекта: открытые задачи, просрочки, приёмка, приоритеты, обезличенная загрузка. События с начала ведения журнала показываются отдельно. Telegram не читается. Не отправляет сообщения.",{objectId:id},["objectId"]],
 ["dumich_telegram_issues","Только классифицированные операционные сигналы разрешённых и действующих рабочих групп, связанные с доступными досками выбранного предприятия; период UTC до 31 дня. Не является чтением переписки или ответов.",period,periodKeys],
 ["dumich_documents","Метаданные доступных документов выбранного объекта. Без содержимого и персональных данных.",{objectId:id},["objectId"]],
 ["dumich_integrations","Сохранённое состояние, свежесть, покрытие истории и факты обмена выбранного объекта. Не выполняет внешних запросов.",{objectId:id},["objectId"]],
 ["dumich_business_audit","Сводка доступных журналов по объекту и периоду, без выдуманных данных и без заключения о соответствии законодательству.",period,periodKeys]
];
const specByName=new Map(businessSpecs.map(x=>[x[0],x]));
const fail=(code,message)=>Object.assign(new Error(message),{code});
const unavailable=()=>({status:"unavailable",message:"Источник недоступен или доступ не подтверждён."});
export function validateBusinessToolArgs(name,args){
 const spec=specByName.get(name);
 if(!spec||!args||typeof args!=="object"||Array.isArray(args)||Object.keys(args).some(k=>!spec[3].includes(k))||spec[3].some(k=>!Object.hasOwn(args,k)))throw fail("invalid_arguments","Укажите только предусмотренные параметры.");
 if(spec[3].includes("objectId")&&!validBusinessId(args.objectId))throw fail("invalid_arguments","Выберите объект из списка предприятий.");
 if(spec[3].includes("start")&&(!validBusinessDate(args.start)||!validBusinessDate(args.end)||args.end<args.start||(Date.parse(args.end)-Date.parse(args.start))/86400000>365))throw fail("invalid_arguments","Укажите корректный период не более 366 дней.");
 if(name==="dumich_prepare_telegram_task"&&(!validBusinessId(args.boardId)||!validBusinessDate(args.dueDate)||!/^20\d{2}-\d{2}-\d{2}$/.test(args.dueDate)||typeof args.title!=="string"||!args.title.trim()||args.title.length>200||typeof args.criterion!=="string"||!args.criterion.trim()||args.criterion.length>500||!["normal","high","critical"].includes(args.priority)))throw fail("invalid_arguments","Проверьте черновик поручения.");
 if(name==="dumich_remarked_analytics"&&(Date.parse(args.end)-Date.parse(args.start))/86400000>364)throw fail("invalid_arguments","Период до 365 дней включительно.");
 if(name==="dumich_telegram_issues"&&(Date.parse(args.end)-Date.parse(args.start))/86400000>30)throw fail("invalid_arguments","Период до 31 дня включительно (UTC).");
 return {...args,...(args.objectId?{objectId:args.objectId.toLowerCase()}:{})};
}
const num=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const bool=v=>typeof v==="boolean"?v:null;
const stamp=v=>{
 if(!(typeof v==="string"||v instanceof Date)||!Number.isFinite(Date.parse(v)))return null;
 return new Date(v).toISOString();
};
const choice=(v,allowed)=>allowed.includes(v)?v:null;
// Expose only structured facts already available to the permitted object.
// Never return labels, raw reports, credentials, Telegram IDs or free-form notes.
function safeConnection(c){
 const f=c.facts;
 const t=f?.telegram,h=f?.coverage;
 return {provider:c.provider,configured:bool(c.configured),enabled:bool(c.enabled),
  state:choice(c.state,["draft","configured","verified","error","disconnected","paused","unverified","pending","disabled"]),
  checkedAt:stamp(c.checked_at),factsAvailable:!!f,lastSyncAt:stamp(f?.syncAt),
  dataThrough:validBusinessDate(f?.through)?f.through:null,syncing:bool(f?.syncing),
  schedule:c.schedule?{enabled:bool(c.schedule.enabled),intervalMinutes:count(c.schedule.interval_minutes),nextAt:stamp(c.schedule.next_at),failures:count(c.schedule.failures)}:null,
  history:h?{recentDays:count(h.recent),coveredDays:count(h.archive),expectedDays:count(h.expected)}:null,
  telegram:t?{webhookRegistered:bool(t.registered),boundGroupCount:Array.isArray(t.groups)?t.groups.length:null,
    receivedAt:stamp(t.receivedAt),sentAt:stamp(t.sentAt),delivery:choice(t.delivery,["queued","claimed","sent","failed","cancelled","uncertain","pending","sending"])}:null,
  lastEvent:f?.lastEvent?{at:stamp(f.lastEvent.at),outcome:choice(f.lastEvent.outcome,["success","error","cancelled"])}:null};
}
// Evidence is metadata of existing native task reports/manager review only.
// A status or a text assertion is never sufficient to prove acceptance.
export function safeTaskEvidence(t){
 const a=t.auditData;
 const reports=Array.isArray(a?.reports)?a.reports.filter(r=>r&&typeof r.actor==="string"&&r.actor.trim()&&stamp(r.at)&&Number.isSafeInteger(r.revision)&&r.revision>=0):[];
 const latest=reports.slice().sort((x,y)=>y.revision-x.revision)[0];
 const review=a?.acceptance;
 const at=stamp(review?.at);
 const decision=choice(review?.decision,["accept","return"]);
 const validReview=!!(at&&decision&&typeof review.actorId==="string"&&review.actorId.trim()&&typeof review.evidence==="string"&&review.evidence.trim());
 const accepted=t.status==="done"&&validReview&&decision==="accept"&&(!latest||Date.parse(at)>=Date.parse(stamp(latest.at)));
 const returned=t.status==="in_progress"&&validReview&&decision==="return"&&(!latest||Date.parse(at)>=Date.parse(stamp(latest.at)));
 return {reportCount:reports.length,latestReportAt:latest?stamp(latest.at):null,photoReported:latest?bool(latest.photo):null,
  state:accepted?"accepted":returned?"returned":t.status==="review"?(latest?"submitted_for_review":"review_without_report_metadata"):t.status==="done"?"done_without_verified_acceptance":latest?"report_on_record":"no_report_metadata",
  acceptanceAt:accepted?at:null,returnedAt:returned?at:null,
  limitations:"Метаданные сохранённых отчётов и решения о приёмке; качество результата, снимок и текст не проверяются."};
}
function safeTask(t,asOf){
 const dueAt=stamp(t.dueAt),status=choice(t.status,["new","in_progress","review","done"]);
 return {id:t.id,status,assigned:!!t.assigneeId,dueAt,
  overdue:status==="done"?false:status&&dueAt&&asOf?Date.parse(dueAt)<Date.parse(asOf):null,
  priority:choice(t.auditData?.priority,["normal","high","critical"]),
  reportedComplete:t.auditData?.sourceStatus==="✅ Выполнена",evidence:safeTaskEvidence(t)};
}
// Current-state accountability summary. Request-local aliases only; no employee
// IDs, names, task text or cross-request staff identifiers leave this function.
export function summarizeTaskExecution(rows,asOf,possiblyTruncated=false){
 const now=asOf?Date.parse(asOf):NaN;
 const validClock=Number.isFinite(now);
 const known=rows.filter(({task})=>["new","in_progress","review","done"].includes(task.status));
 const active=known.filter(({task})=>task.status!=="done");
 const counters=items=>({
  open:items.length,
  new:items.filter(({task})=>task.status==="new").length,
  inProgress:items.filter(({task})=>task.status==="in_progress").length,
  awaitingReview:items.filter(({task})=>task.status==="review").length,
  overdue:validClock?items.filter(({task})=>task.overdue===true).length:null,
  withoutDeadline:items.filter(({task})=>task.dueAt===null).length,
  dueWithin24h:validClock?items.filter(({task})=>task.dueAt!==null&&Date.parse(task.dueAt)>=now&&Date.parse(task.dueAt)<=now+86400000).length:null,
  critical:items.filter(({task})=>task.priority==="critical").length,
  high:items.filter(({task})=>task.priority==="high").length,
  priorityUnknown:items.filter(({task})=>task.priority===null).length
 });
 const groups=new Map();
 let unassigned=0,unresolvedAssignee=0;
 for(const row of active){
  if(typeof row.assigneeId!=="string"||!row.assigneeId.trim()){
   if(row.task.assigned)unresolvedAssignee++;else unassigned++;
   continue;
  }
  if(!groups.has(row.assigneeId))groups.set(row.assigneeId,[]);
  groups.get(row.assigneeId).push(row);
 }
 const workload=[...groups.values()].map((items,i)=>({assigneeAlias:"Исполнитель "+(i+1),...counters(items)}));
 const ranks={critical:0,high:1,normal:2};
 const ranked=active.filter(({task})=>task.priority==="critical"||task.priority==="high"||task.overdue===true)
  .sort((a,b)=>(ranks[a.task.priority]??3)-(ranks[b.task.priority]??3)||
   Number(b.task.overdue===true)-Number(a.task.overdue===true)||
   (a.task.dueAt?Date.parse(a.task.dueAt):Infinity)-(b.task.dueAt?Date.parse(b.task.dueAt):Infinity)||
   String(a.task.id).localeCompare(String(b.task.id)));
 return {asOf,possiblyTruncated,coverage:rows.length?"returned_tasks_only":"no_returned_tasks",...counters(active),
  doneAtSnapshot:known.filter(({task})=>task.status==="done").length,
  acceptedWithReviewAmongReturned:known.filter(({task})=>task.evidence?.state==="accepted").length,
  doneWithoutVerifiedAcceptanceAmongReturned:known.filter(({task})=>task.evidence?.state==="done_without_verified_acceptance").length,
  reviewWithReportAmongReturned:active.filter(({task})=>task.evidence?.state==="submitted_for_review").length,
  unknownStatus:rows.length-known.length,unassigned,unresolvedAssignee,assignedPeopleAmongReturned:groups.size,
  workload,priorityCandidatesAmongReturned:ranked.length,priorityList:ranked.slice(0,20).map(({boardId,task})=>({boardId,...task})),
  limitations:["Текущий срез возвращённых задач, не отчёт о завершениях за день.","Псевдонимы исполнителей действуют только в данном ответе; имена и идентификаторы не передаются.","Количество задач не является оценкой трудозатрат, эффективности или дисциплинарным рейтингом.","Приоритет только явно указанный; без срока просрочка неизвестна. Отчёт о выполнении не равен приёмке."]};
}
// Current-day preview, not a reconstruction of past activity. Never substitute
// the runner timezone or count all completed tasks as today's accepted results.
export function buildDirectorReport(snapshot,timezone){
 let date=null;
 if(typeof timezone==="string"&&snapshot.asOf){
  try{
   const p=new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(snapshot.asOf));
   const parts=Object.fromEntries(p.map(v=>[v.type,v.value]));
   const d=parts.year+"-"+parts.month+"-"+parts.day;
   if(validBusinessDate(d))date=d;
  }catch{}
 }
 const s=snapshot.executionSummary;
 const available=snapshot.status==="available"&&!!s;
 const actions=[];
 if(available){
  if(s.critical>0)actions.push({kind:"critical",count:s.critical,recommendation:"Проверить критические поручения."});
  if(s.overdue>0)actions.push({kind:"overdue",count:s.overdue,recommendation:"Уточнить причины просрочки и согласовать дальнейшие действия."});
  if(s.awaitingReview>0)actions.push({kind:"review",count:s.awaitingReview,recommendation:"Проверить доказательства результата и провести приёмку."});
  if(s.unassigned>0)actions.push({kind:"unassigned",count:s.unassigned,recommendation:"Назначить ответственных в COO."});
  if(s.withoutDeadline>0)actions.push({kind:"deadline",count:s.withoutDeadline,recommendation:"Уточнить сроки в COO."});
 }
 return {status:snapshot.status,kind:"director_current_snapshot",reportDate:date,timezone:date?timezone:null,asOf:snapshot.asOf??null,
  source:"Dumich COO / разрешённые доски",coverage:{availableBoards:available?snapshot.boards.length:0,possiblyTruncated:snapshot.possiblyTruncated??null,completeObjectCoverageConfirmed:false},
  executionSummary:available?s:null,recommendedChecks:actions,
  dailyFlow:{created:null,completed:null,accepted:null,status:"event_history_not_verified"},
  telegram:{status:"not_read",messages:null,responses:null,issues:null},delivery:{status:"not_sent"},
  limitations:["Предварительный отчёт по текущему состоянию доступных задач, не полная суточная история.","Доступ к объекту и членство на доске обязательны; нет данных не означает нет проблем.","Рекомендации основаны на счётчиках, причины задержек и качество результата требуют проверки.","Сообщения Telegram и фактические дневные переходы не прочитаны; отчёт не отправлялся."]};
}
const cleanRecord=(module,r)=>{
 // Only structured aggregate values and validated fixed choices cross the MCP boundary.
 // No free-form notes, employee IDs, guest IDs, document bodies or secret material.
 const p={};
 for(const f of BUSINESS_MODULES[module].fields){
  if(f.type==="number")p[f.label]=num(r.payload?.[f.key]);
  else if(f.type==="choice"&&f.options.includes(r.payload?.[f.key]))p[f.label]=r.payload[f.key];
 }
 const metrics=businessMetrics(module,r.payload||{}).map(([label,value,unit])=>({label,value:num(value),unit:typeof unit==="string"&&["%","RUB","USD","EUR","GBP","ч","чел.",""].includes(unit)?unit:""}));
 return {id:r.id,date:r.workDate,status:r.status,values:p,metrics};
};
async function readJournal(pool,actor,module,args){
 const c=await pool.connect();let discard;
 try{
  await c.query("BEGIN READ ONLY");
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
  const r=await c.query("SELECT dumich_business.list_records($1,$2::uuid,$3::date,$4::date) AS result",[module,args.objectId,args.start,args.end]);
  const d=r.rows[0]?.result;
  if(!d||!Array.isArray(d.records)||!Number.isSafeInteger(Number(d.total))||Number(d.total)<0)throw Error("Invalid journal");
  const rows=d.records.filter(x=>x.objectId===args.objectId);
  if(rows.length!==d.records.length)throw Error("Scope mismatch");
  await c.query("COMMIT");
  return {status:Number(d.total)?"available":"no_data",source:"Рабочий журнал Dumich COO",period:{start:args.start,end:args.end},total:Number(d.total),returned:rows.length,truncated:Number(d.total)>rows.length,records:rows.map(r=>cleanRecord(module,r))};
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
}
async function readTelegramIssues(pool,actor,args){
 const c=await pool.connect();let discard;
 try{
  await c.query("BEGIN READ ONLY");
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
  const d=(await c.query("SELECT dumich_telegram.mcp_issue_snapshot($1::uuid,$2::date,$3::date) AS result",[args.objectId,args.start,args.end])).rows[0]?.result;
  if(!d||!Array.isArray(d.items)||d.items.length>100||typeof d.truncated!=="boolean"||!Number.isSafeInteger(d.activeGroups)||d.activeGroups<0)throw Error("Invalid Telegram snapshot");
  const items=d.items.map(i=>{
   const receivedAt=stamp(i.receivedAt),department=choice(i.department,["safety","engineering","kitchen","service","warehouse","people","bar"]),priority=choice(i.priority,["urgent","normal"]),reviewStatus=choice(i.reviewStatus,["pending","accepted","dismissed"]);
   if(!receivedAt||!department||!priority||!reviewStatus||!validBusinessId(i.boardId)||(reviewStatus==="accepted"?(!validBusinessId(i.taskId)||!["new","in_progress","review","done"].includes(i.taskStatus)):(i.taskId!==null||i.taskStatus!==null)))throw Error("Invalid Telegram item");
   return {receivedAt,department,priority,reviewStatus,boardId:i.boardId,taskId:i.taskId,taskStatus:i.taskStatus};
  });
  await c.query("COMMIT");
  return {status:d.activeGroups===0?"no_verified_groups":items.length?"available":"no_data",source:"Классифицированный Telegram inbox",period:{start:args.start,end:args.end,timezone:"UTC"},activeGroups:d.activeGroups,returned:items.length,possiblyTruncated:d.truncated,items,
    summary:{pending:items.filter(i=>i.reviewStatus==="pending").length,linkedTasks:items.filter(i=>i.reviewStatus==="accepted").length,dismissed:items.filter(i=>i.reviewStatus==="dismissed").length,urgent:items.filter(i=>i.priority==="urgent").length},
    coverage:"Только сигналы с действующей однозначной привязкой к объекту и доступной доской, после текущей активации webhook; до 100 последних записей. Полнота истории не подтверждена.",
    messageTextAvailable:false,employeeRepliesAvailable:false,limitations:"Тексты, отправители, идентификаторы Telegram и личные чаты не возвращаются. Связь с задачей не является доказательством выполнения или ответом сотрудника."};
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
}
export async function runBusinessTool({name,args,actor,pool,tenantPool,env,audit,clock=()=>new Date().toISOString()}){
 if(env.DUMICH_DEPLOYMENT_ENV!=="dev"||env.DUMICH_MCP_BUSINESS_READ_ENABLED!=="true"||!actor?.id||!actor.tenantId||!["owner","admin"].includes(actor.role))throw fail("forbidden","Доступ к рабочим данным не предоставлен.");
 args=validateBusinessToolArgs(name,args);
 if(env.DUMICH_MCP_ACCESS_ENABLED!=="true")throw fail("forbidden","Доступ не настроен.");
 const grants=await readChatgptAccess(pool,actor);
 const allowed=new Map(grants.map(g=>[g.objectId,new Set(g.sections)]));
 const allowedSection=name==="dumich_prepare_telegram_task"?"tasks":name==="dumich_remarked_analytics"?"marketing":name==="dumich_daily_report"?"tasks":name==="dumich_telegram_issues"?"communications":name.slice("dumich_".length);
 if(args.objectId&&(!allowed.has(args.objectId)||(!["business_profile","business_audit"].includes(allowedSection)&&!allowed.get(args.objectId).has(allowedSection))))throw fail("forbidden","Разрешение на объект или раздел отсутствует.");
 if(name==="dumich_prepare_telegram_task"&&(env.DUMICH_MCP_TELEGRAM_DRAFT_ENABLED!=="true"||env.DUMICH_TASK_BOARDS_ENABLED!=="true"||!allowed.get(args.objectId)?.has("communications")))throw fail("forbidden","Для черновика нужны разрешения tasks и communications.");
 if(name==="dumich_telegram_issues"&&!allowed.get(args.objectId)?.has("tasks"))throw fail("forbidden","Для связи Telegram с задачами нужны разрешения communications и tasks.");
 const registry=await createOrganizationRepository({pool,actor}).list();
 if(!registry.organization||registry.organization.id!==actor.tenantId)throw fail("forbidden","Организация недоступна.");
 const objects=registry.objects.filter(o=>o.active===true&&allowed.has(o.id));
 const company=o=>registry.companies.find(c=>c.id===o.companyId)?.name??null;
 const profile=o=>({id:o.id,name:o.name,kind:o.kind,timezone:o.timezone,company:company(o),active:o.active});
 let value;
 if(name==="dumich_business_list")value={organization:registry.organization.name,objects:objects.map(profile),limit:500,possiblyTruncated:registry.objects.length===500};
 else{
  const object=objects.find(o=>o.id===args.objectId);
  if(!object)throw fail("object_unavailable","Объект недоступен. Выберите его из списка предприятий.");
  const module=name.slice("dumich_".length);
  if(name==="dumich_business_profile")value={organization:registry.organization.name,object:profile(object)};
  else if(name==="dumich_prepare_telegram_task"){
   const repo=createPostgresTaskBoardRepository({pool,actor});
   const board=(await repo.list()).find(b=>b.id===args.boardId.toLowerCase()&&b.objectId===object.id&&b.role==="owner");
   if(!board)throw fail("object_unavailable","Выберите доступную доску ресторана, которой вы управляете.");
   const delivery=await repo.telegram({boardId:board.id});
   if(!Array.isArray(delivery?.routes)||delivery.routes.length===0)throw fail("object_unavailable","Нет разрешённых групп для доски.");
   const draft={id:randomUUID(),objectId:object.id,boardId:board.id,title:args.title.trim(),criterion:args.criterion.trim(),due:args.dueDate,priority:args.priority};
   const fragment=new URLSearchParams({taskDraft:JSON.stringify(draft)}).toString();
   value={status:"draft_only",draft,boardTitle:board.title,availableRouteCount:delivery.routes.length,reviewUrl:"https://app.dumrauf.online/tasks#"+fragment,message:"Откройте ссылку в Graphite, выберите ответственного и разрешённую группу, проверьте срок и подтвердите. Задача ещё не создана, сообщение не отправлено."};
  }
  else if(name==="dumich_remarked_analytics")value=await createConnectRuntime({pool,actor,env}).historicalGuestAnalytics(object.id,{start:args.start,end:args.end});
  else if(journalSpecs.some(([m])=>m===module))value=env.DUMICH_BUSINESS_ENABLED==="true"?await readJournal(pool,actor,module,args):unavailable();
  else if(name==="dumich_business_audit"){
   const sections={};
   for(const [m] of journalSpecs){
    if(!allowed.get(object.id).has(m))continue;
    if(env.DUMICH_BUSINESS_ENABLED!=="true"){sections[m]=unavailable();continue;}
    try{
     const j=await readJournal(pool,actor,m,args);
     const active=j.records.filter(r=>r.status!=="archived");
     sections[m]={status:j.status,total:j.total,returned:j.returned,truncated:j.truncated,openAmongReturned:active.filter(r=>["open","in_progress"].includes(r.status)).length,doneAmongReturned:active.filter(r=>r.status==="done").length,source:j.source,recentRecords:active.slice(0,7),recentRecordsOnly:true};
    }catch{sections[m]=unavailable();}
   }
   value={period:{start:args.start,end:args.end},sections,limitations:["Только сохранённые журналы, без внешних запросов.","Не является полной проверкой предприятия; отсутствие записи не означает отсутствие проблемы.","Для полного финансового расчёта запросите финансовый журнал отдельно."]};
  }else if(name==="dumich_tasks"||name==="dumich_daily_report"){
   if(env.DUMICH_TASK_BOARDS_ENABLED!=="true")value=name==="dumich_daily_report"?buildDirectorReport({...unavailable(),asOf:stamp(clock())},object.timezone):unavailable();
   else{
    const repo=createPostgresTaskBoardRepository({pool,actor});
    const boards=await repo.list();
    const matched=boards.filter(b=>b.objectId===object.id);
    const selected=matched.slice(0,10);
    const out=[],executionRows=[],asOf=stamp(clock());
    for(const b of selected){
     const d=await repo.detail({boardId:b.id,includeMembers:false});
     if(d.objectId!==object.id)continue;
     // Task titles are deliberately omitted: they may contain private staff information.
     const canWrite=env.DUMICH_MCP_TASK_WRITE_ENABLED==="true"&&actor.role==="owner"&&d.role==="owner"&&allowed.get(object.id).has("tasks_write");
     const tasks=d.tasks.map(t=>({...safeTask(t,asOf),...(canWrite&&name==="dumich_tasks"?{title:typeof t.title==="string"?t.title.slice(0,200):null,revision:Number.isSafeInteger(Number(t.revision))?Number(t.revision):null,criterion:typeof t.auditData?.criterion==="string"?t.auditData.criterion.slice(0,500):null}: {})}));
     for(let i=0;i<tasks.length;i++)executionRows.push({boardId:d.id,task:tasks[i],assigneeId:d.tasks[i].assigneeId});
     out.push({id:d.id,title:d.title,role:d.role,returned:tasks.length,possiblyTruncated:tasks.length===500,
      summary:{overdueAmongReturned:tasks.filter(t=>t.overdue===true).length,withoutDeadlineAmongReturned:tasks.filter(t=>t.dueAt===null).length,reviewAmongReturned:tasks.filter(t=>t.status==="review").length,doneAmongReturned:tasks.filter(t=>t.status==="done").length},tasks});
    }
    const possiblyTruncated=boards.length===100||matched.length>selected.length||out.some(b=>b.possiblyTruncated);
    value={status:out.length?"available":"no_data",asOf,boards:out,possiblyTruncated,executionSummary:summarizeTaskExecution(executionRows,asOf,possiblyTruncated),limitations:"Только доски с членством пользователя и точной привязкой к выбранному объекту. Сводка только по возвращённым задачам; без срока просрочка неизвестна. Отчёт о выполнении не равен приёмке."};
    if(name==="dumich_daily_report"){
     value=buildDirectorReport(value,object.timezone);
     if(env.DUMICH_TASK_EVENTS_ENABLED==="true"&&out.length&&value.reportDate){
      value.dailyFlow=await repo.dailyFlow({objectId:object.id,boardIds:out.map(b=>b.id),reportDate:value.reportDate,timezone:value.timezone,asOf});
      value.limitations.pop();
      value.limitations.push("События доступных досок с начала ведения журнала до момента отчёта. Повторные сдачи считаются отдельно. completed — переход в done, accepted — из них с явной приёмкой. Telegram не читался, отправки нет.");
     }
    }
   }
  }else if(name==="dumich_telegram_issues"){
   value=env.DUMICH_MCP_TELEGRAM_METADATA_ENABLED==="true"&&env.DUMICH_CONNECT_ENABLED==="true"&&env.DUMICH_CONNECT_TELEGRAM_ENABLED==="true"&&env.DUMICH_TELEGRAM_ENABLED==="true"?await readTelegramIssues(pool,actor,args):unavailable();
  }else if(name==="dumich_documents"){
   const documents=(await createPostgresDocumentRepository({pool:tenantPool,actor}).list()).filter(d=>d.objectId===object.id);
   value={status:documents.length?"available":"no_accessible_metadata",documents,limit:100,limitations:"Только разрешённые метаданные; содержимое документов не передаётся."};
  }else if(name==="dumich_integrations"){
   if(env.DUMICH_CONNECT_ENABLED!=="true")value=unavailable();
   else{
    const data=await createConnectRuntime({pool,actor,env}).overview();
    value={status:"available",connections:data.connections.filter(c=>c.object_id===object.id).map(safeConnection),limitations:"Сохранённое состояние и факты текущей ревизии. Внешние сервисы не проверялись; отсутствие факта не означает сбой или нулевой показатель."};
   }
  }else throw fail("unknown_tool","Инструмент недоступен.");
  const route=({dumich_tasks:"tasks",dumich_daily_report:"tasks",dumich_telegram_issues:"tasks",dumich_integrations:"integrations",dumich_documents:"knowledge",dumich_remarked_analytics:"guests",dumich_finance:"finance"})[name]||"analytics";
  value={object:profile(object),...value,openInDumich:"https://app.dumrauf.online/"+route};
 }
 // Recheck grants after reading, before emitting any data (revocation/expiry during query).
 const fresh=new Map((await readChatgptAccess(pool,actor)).map(g=>[g.objectId,new Set(g.sections)]));
 const checked=args.objectId?[args.objectId]:objects.map(o=>o.id);
 if(checked.some(o=>!fresh.has(o)||[...allowed.get(o)].some(s=>!fresh.get(o).has(s))))throw fail("forbidden","Разрешение изменилось.");
 // Record only the identity, tool and selected scope, never input content or returned data.
 await audit.write({tenantId:actor.tenantId,actor:actor.id,type:"mcp.business.read",at:clock(),outcome:"success",metadata:{tool:name,...(args.objectId?{objectId:args.objectId}:{}),...(args.start?{start:args.start,end:args.end}:{})}});
 return value;
}
