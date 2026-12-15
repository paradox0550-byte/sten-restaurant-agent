import {createPostgresTaskBoardRepository} from "../core/postgres-task-board-repository.js";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function decisionPlan(p){
 const text=(x,n)=>typeof x==="string"&&x.trim()&&x.length<=n;
 if(!p||p.confirm!==true||!(p.objectId===null||uuid.test(p.objectId))||!text(p.criterion,500)||
  !["normal","high","critical"].includes(p.priority)||!/^20\d{2}-\d{2}-\d{2}$/.test(p.dueDate)||
  !Number.isFinite(Date.parse(p.dueDate))||new Date(p.dueDate).toISOString().slice(0,10)!==p.dueDate)return null;
 const s=p.source,kind=s?.kind;
 let source;
 if(kind==="manual"&&uuid.test(s.id))source={kind,id:s.id.toLowerCase()};
 else if(kind==="message"&&uuid.test(s.conversationId)&&text(s.messageId,64)&&/^[0-9a-f-]+$/i.test(s.messageId))
  source={kind,conversationId:s.conversationId.toLowerCase(),messageId:s.messageId};
 else if(kind==="deviation"&&[s.metric,s.scope,s.unit,s.period,s.source,s.plan].every(x=>text(x,200))&&[s.actual,s.target].every(Number.isFinite)&&["min","max"].includes(s.direction)&&/^20\d{2}-(0[1-9]|1[012])$/.test(s.period))
  source={kind,metric:s.metric.trim(),scope:s.scope.trim(),unit:s.unit.trim(),period:s.period.trim(),actual:s.actual,target:s.target,direction:s.direction,source:s.source.trim(),plan:s.plan.trim()};
 else return null;
 let dispatch;
 if("dispatch" in p){
  const d=p.dispatch;
  if(!p.objectId||!d||d.confirm!==true||typeof d.connectionId!=="string"||!uuid.test(d.connectionId)||typeof d.chatId!=="string"||!/^-[0-9]{1,20}$/.test(d.chatId)||!Number.isSafeInteger(d.revision)||d.revision<0||Object.keys(d).some(k=>!["confirm","connectionId","chatId","revision"].includes(k)))return null;
  dispatch={connectionId:d.connectionId.toLowerCase(),chatId:d.chatId,revision:d.revision};
 }
 return {source,objectId:p.objectId,dueDate:p.dueDate,priority:p.priority,criterion:p.criterion.trim(),...(dispatch?{dispatch}:{})};
}
export async function handleTaskBoardRequest({request,path,actor,pool,json,dispatchEnabled=false}){
 const parts=path.split("/").slice(3);
 const repo=createPostgresTaskBoardRepository({pool,actor});
 const invitations=parts.length===1&&parts[0]==="invitations";
 if(request.method==="GET"&&invitations)return json({items:await repo.invitation({op:"list"})});
 if(request.method==="GET"&&parts.length===1&&parts[0]==="employees"){
  if(!["owner","admin"].includes(actor.role))return json({error:"forbidden"},403);
  return json({employees:await repo.directory()});
 }
 const resultPath=parts.length===4&&uuid.test(parts[0])&&parts[1]==="tasks"&&uuid.test(parts[2])&&parts[3]==="result";
 if(request.method==="GET"&&resultPath){
  const revision=new URL(request.url).searchParams.get("revision");
  if(!/^[1-9]\d{0,8}$/.test(revision))return json({error:"invalid_revision"},400);
  const photo=await repo.evidence({boardId:parts[0],taskId:parts[2],revision:Number(revision)});
  return photo?json({photo}):json({error:"not_found"},404);
 }
 if(request.method==="GET"&&parts.length===0)return json({boards:await repo.list()});
 if(request.method==="GET"&&parts.length===1&&uuid.test(parts[0]))return json({board:await repo.detail({boardId:parts[0]})});
 if(request.method==="GET"&&parts.length===2&&uuid.test(parts[0])&&parts[1]==="telegram"){
  if(!dispatchEnabled)return json({error:"feature_disabled"},503);
  if(!["owner","admin"].includes(actor.role))return json({error:"forbidden"},403);
  return json(await repo.telegram({boardId:parts[0]}));
 }
 if(request.method!=="POST")return json({error:"method_not_allowed"},405);
 if(!invitations&&!["owner","admin","manager"].includes(actor.role))return json({error:"forbidden"},403);
 const limit=resultPath?610000:parts.length===2&&parts[1]==="action-plan"?240000:16384;
 if(Number(request.headers?.get?.("content-length"))>limit)return json({error:"body_too_large"},413);
 let body;try{const raw=await request.text();if(Buffer.byteLength(raw)>limit)return json({error:"body_too_large"},413);body=JSON.parse(raw);if(!body||typeof body!=="object"||Array.isArray(body))throw Error();}catch{return json({error:"invalid_body"},400);}
 if(invitations){
  if(body.confirm!==true||!["accept","confirm","cancel"].includes(body.op)||!uuid.test(body.token)||typeof body.token!=="string")return json({error:"invalid_invitation"},400);
  try{return json(await repo.invitation({op:body.op,token:body.token}));}
  catch(e){if(["42501","23505"].includes(e.code))return json({error:"invitation_unavailable"},409);throw e;}
 }
 if(resultPath){
  const {revision,note,photo}=body;
  if(body.confirm!==true||!Number.isSafeInteger(revision)||revision<0||typeof note!=="string"||!note.trim()||note.length>1600)return json({error:"invalid_report"},400);
  // Only an exact, bounded RGB bitmap. No untrusted file container, metadata or external URL.
  if(photo!=null&&(![photo.width,photo.height].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=384)||
    typeof photo.rgb!=="string"||photo.rgb.length!==photo.width*photo.height*4||!/^[a-zA-Z0-9+/]+$/.test(photo.rgb)||
    Object.keys(photo).some(k=>!["width","height","rgb"].includes(k))))return json({error:"invalid_photo"},400);
  try{return json({task:await repo.submit({boardId:parts[0],taskId:parts[2],revision,note,photo})});}
  catch(e){if(e.code==="42501")return json({error:"stale_or_denied"},409);throw e;}
 }
 const title=typeof body.title==="string"&&body.title.trim().length>0&&body.title.trim().length<=200;
 if(parts.length===0&&title)return json({board:await repo.createBoard({title:body.title})},201);
 const [boardId,kind,taskId,action]=parts;
 if(!uuid.test(boardId??""))return json({error:"invalid_board"},400);
 if(parts.length===4&&kind==="tasks"&&uuid.test(taskId??"")&&action==="measure"){
  if(body.confirm!==true||!Number.isSafeInteger(body.revision)||body.revision<1||!Number.isFinite(body.actual)||
    typeof body.source!=="string"||!body.source.trim()||body.source.length>200||!/^20\d{2}-(0[1-9]|1[012])$/.test(body.period))return json({error:"invalid_measurement"},400);
  const observation={kind:"result",actual:body.actual,period:body.period,source:body.source.trim()};
  try{return json({measurement:await repo.measure({boardId,taskId,revision:body.revision,observation})});}
  catch(e){if(e.code==="42501")return json({error:"stale_or_denied"},409);throw e;}
 }
 if(parts.length===2&&kind==="action-plan"&&body.confirm===true&&Array.isArray(body.rows)&&body.rows.length>=1&&body.rows.length<=100){
  const fields=["sourceKey","zone","observation","response","criterion","responsible","dueDate","sourceStatus","externalRef","sourcePhoto"];
  const valid=body.rows.every(r=>r&&typeof r==="object"&&!Array.isArray(r)&&Number.isSafeInteger(r.number)&&r.number>0&&r.number<=999999&&fields.every(k=>typeof r[k]==="string"&&r[k].length<=4000)&&/^[A-Za-z0-9:_-]{1,160}$/.test(r.sourceKey)&&r.zone.trim()&&r.observation.trim()&&/^\d{4}-\d{2}-\d{2}$/.test(r.dueDate)&&["Не начата","🟡 В работе","🔎 На проверке","✅ Выполнена"].includes(r.sourceStatus));
  if(!valid||new Set(body.rows.map(r=>r.sourceKey)).size!==body.rows.length)return json({error:"invalid_action_plan"},400);
  const rows=body.rows.map(r=>Object.fromEntries(["number",...fields].map(k=>[k,r[k]])));
  return json(await repo.importActionPlan({boardId,rows}),201);
 }
 if(parts.length===4&&kind==="tasks"&&uuid.test(taskId??"")&&action==="audit-review"&&body.confirm===true&&["accept","return"].includes(body.decision)&&Number.isSafeInteger(body.revision)&&body.revision>=0&&typeof body.evidence==="string"&&body.evidence.trim().length>=1&&body.evidence.length<=2000)return json({task:await repo.reviewAudit({boardId,taskId,revision:body.revision,decision:body.decision,evidence:body.evidence})});
 if(parts.length===2&&kind==="tasks"&&title&&(body.assigneeId==null||typeof body.assigneeId==="string")){
  const plan=decisionPlan(body.plan);
  if("plan" in body&&(!plan||!body.assigneeId?.trim()))return json({error:"invalid_decision"},400);
  if(plan?.dispatch&&(!dispatchEnabled||!["owner","admin"].includes(actor.role)))return json({error:"telegram_delivery_unavailable"},403);
  const task=await repo.createTask({boardId,title:body.title,assigneeId:body.assigneeId,plan});
  if(task.conflict)return json({error:"recommendation_already_used"},409);
  return json({task},task.duplicate?200:201);
 }
 if(parts.length===2&&kind==="members"){
  if(body.confirm!==true||!["owner","admin"].includes(actor.role)||typeof body.actorId!=="string"||!body.actorId.trim()||!["editor","viewer"].includes(body.role))return json({error:"invitation_required"},400);
  try{return json(await repo.invitation({op:"issue",boardId,actorId:body.actorId,memberRole:body.role}),201);}
  catch(e){if(e.code==="42501")return json({error:"invitation_unavailable"},409);throw e;}
 }
 if(parts.length===3&&kind==="members"&&taskId==="change"&&typeof body.actorId==="string"&&body.actorId.trim()&&["editor","viewer","remove"].includes(body.role))return json({member:await repo.changeMember({boardId,actorId:body.actorId,memberRole:body.role})});
 if(parts.length===4&&kind==="tasks"&&uuid.test(taskId??"")&&action==="move"&&["new","in_progress","review","done"].includes(body.status)&&Number.isSafeInteger(body.revision)&&body.revision>=0)return json({task:await repo.move({boardId,taskId,status:body.status,revision:body.revision})});
 if(parts.length===2&&kind==="link"&&(body.objectId===null||uuid.test(body.objectId??"")))return json(await repo.editItem({boardId,objectId:body.objectId,operation:"link"}));
 if(parts.length===4&&kind==="tasks"&&uuid.test(taskId??"")&&action==="assign"&&(body.assigneeId===null||typeof body.assigneeId==="string")&&Number.isSafeInteger(body.revision)&&body.revision>=0)return json(await repo.editItem({boardId,taskId,assigneeId:body.assigneeId,revision:body.revision,operation:"assign"}));
 return json({error:"invalid_operation"},400);
}
