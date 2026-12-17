import {timingSafeEqual,randomUUID,createHash} from "node:crypto";
import {normalizeTelegramUpdate} from "../integrations/telegram/operations-agent.js";
async function tx(pool,actor,work){const c=await pool.connect();let discard;try{await c.query("BEGIN");if(actor)await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);const result=await work(c);await c.query("COMMIT");return result;}catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}}
export async function telegramWebhook({request,pool,env,json,readJson}){
 const secret=env.DUMICH_TELEGRAM_WEBHOOK_SECRET;
 const supplied=request.headers.get("x-telegram-bot-api-secret-token")||"";
 if(env.DUMICH_TELEGRAM_ENABLED!=="true"||typeof secret!=="string"||secret.length<32)return json({error:"feature_disabled"},503);
 if(Buffer.byteLength(secret)!==Buffer.byteLength(supplied)||!timingSafeEqual(Buffer.from(secret),Buffer.from(supplied)))return json({error:"forbidden"},403);
 if(request.method!=="POST")return json({error:"method_not_allowed"},405);
 try{const update=await readJson(request,262144);const chat=String(update?.message?.chat?.id??"");const item=normalizeTelegramUpdate(update,new Set([chat]));if(item)await tx(pool,null,c=>c.query("SELECT dumich_telegram.accept_message($1,$2,$3,$4,$5)",[item.chatId,item.messageId,item.updateId,item.department,item.priority]));return json({ok:true});}catch{return json({error:"telegram_ingest_failed"},503);}
}
export async function telegramAdmin({request,path,pool,actor,json,readJson,connected=false,dispatch=false,externalTasks=false}){
 if(!["owner","admin"].includes(actor.role))return json({error:"forbidden"},403);
 try{return await tx(pool,actor,async c=>{
 const active=await c.query("SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=$1 AND auth_user_id=$2 AND status='active' AND role IN ('owner','admin')",[actor.tenantId,actor.id]);if(active.rowCount!==1)return json({error:"forbidden"},403);
 const externalUuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
 if(path==="/v1/telegram/external-actions"){
  if(actor.role!=="owner"||!connected)return json({error:"forbidden"},403);
  if(request.method==="GET")return json({actions:(await c.query("SELECT dumich_connect.external_action_admin('list') AS result")).rows[0].result});
  if(request.method!=="POST")return json({error:"method_not_allowed"},405);
  const x=await readJson(request,16384);
  const validDay=v=>typeof v==="string"&&/^20\d{2}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  if(!x||x.confirm!==true||!externalUuid(x.connectionId)||typeof x.updateId!=="string"||!/^\d{1,20}$/.test(x.updateId)||!["accept","reject"].includes(x.choice)||(x.day!=null&&!validDay(x.day))||(x.note!=null&&(typeof x.note!=="string"||x.note.length>500)))return json({error:"invalid_review"},400);
  const result=(await c.query("SELECT dumich_connect.external_action_admin('review',$1::uuid,$2,$3,$4::date,$5) AS result",[x.connectionId,x.updateId,x.choice,x.day??null,x.note??null])).rows[0].result;
  return json({result});
 }
 if(path==="/v1/telegram/external-delivery"){
  if(actor.role!=="owner"||!connected||!dispatch||!externalTasks)return json({error:"delivery_unavailable"},403);
  if(request.method!=="POST")return json({error:"method_not_allowed"},405);
  const x=await readJson(request,16384);
  if(!x||x.confirm!==true||!externalUuid(x.boardId)||!externalUuid(x.taskId)||!externalUuid(x.connectionId)||typeof x.chatId!=="string"||!/^-[0-9]{1,20}$/.test(x.chatId)||!Number.isSafeInteger(x.revision)||x.revision<1||typeof x.username!=="string"||!/^@?[a-zA-Z0-9_]{5,32}$/.test(x.username))return json({error:"invalid_delivery"},400);
  const state=(await c.query("SELECT dumich_connect.enqueue_external_delivery($1::uuid,$2::uuid,$3::uuid,$4,$5::bigint,$6) AS result",[x.boardId,x.taskId,x.connectionId,x.chatId,x.revision,x.username])).rows[0].result;
  return json({state});
 }
 if(path==="/v1/telegram/external-contacts"){
  if(actor.role!=="owner"||!connected)return json({error:"forbidden"},403);
  if(request.method==="GET"){
   const contacts=(await c.query("SELECT dumich_connect.manage_external_contacts('list') AS result")).rows[0].result;
   return json({contacts});
  }
  if(request.method!=="POST")return json({error:"method_not_allowed"},405);
  const x=await readJson(request,16384);
  if(!x||!["save","disable"].includes(x.op)||typeof x.connectionId!=="string"||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(x.connectionId)||typeof x.chatId!=="string"||!/^-[0-9]{1,20}$/.test(x.chatId)||typeof x.username!=="string"||!/^@?[a-zA-Z0-9_]{5,32}$/.test(x.username))return json({error:"invalid_contact"},400);
  if(x.op==="save"&&(typeof x.name!=="string"||!x.name.trim()||x.name.length>120||!["safety","engineering","kitchen","service","warehouse","people","bar","director"].includes(x.department)))return json({error:"invalid_contact"},400);
  const contact=(await c.query("SELECT dumich_connect.manage_external_contacts($1,$2::uuid,$3,$4,$5,$6) AS result",[x.op,x.connectionId,x.chatId,x.username,x.op==="save"?x.name:null,x.op==="save"?x.department:null])).rows[0].result;
  return contact?json({contact}):json({error:"not_found"},404);
 }
 if(request.method==="GET"&&path==="/v1/telegram"){
  const tenant=[actor.tenantId];
  const chats=(await c.query("SELECT chat_id,enabled,notice_confirmed FROM dumich_telegram.chats WHERE tenant_id=$1",tenant)).rows;
  const routes=(await c.query(`SELECT r.chat_id,r.department,r.board_id,r.manager_id,b.title AS board_title,b.object_id
   FROM dumich_telegram.routes r JOIN dumich_tasks.boards b USING(tenant_id,board_id) WHERE r.tenant_id=$1`,tenant)).rows;
  const inbox=(await c.query("SELECT chat_id,message_id,department,priority FROM dumich_telegram.inbox WHERE tenant_id=$1 AND review_status='pending' ORDER BY received_at DESC LIMIT 100",tenant)).rows;
  // Only owned, object-bound boards. Never infer a restaurant for a shared board.
  const boards=connected?(await c.query(`SELECT b.board_id,b.title,b.object_id,
   (SELECT jsonb_agg(p->>'actorId') FROM jsonb_array_elements(dumich_tasks.people(b.board_id)) p
    WHERE p->>'boardRole' IN ('editor','owner')) AS recipients,
   dumich_connect.board_delivery_status(b.board_id)->'routes' AS destinations
   FROM dumich_tasks.boards b JOIN dumich_tasks.members m USING(tenant_id,board_id)
   WHERE b.tenant_id=$1 AND m.actor_id=$2 AND m.role='owner' AND b.object_id IS NOT NULL
   ORDER BY b.board_id LIMIT 100`,[actor.tenantId,actor.id])).rows:[];
  return json({chats,routes,inbox,boards,dispatch,externalTasks});
 }
 if(request.method!=="POST")return json({error:"method_not_allowed"},405);
 const b=await readJson(request,16384);if(!b||typeof b.chatId!=="string"||!/^-[0-9]{1,20}$/.test(b.chatId))return json({error:"invalid_chat"},400);
 if(path==="/v1/telegram/chat"&&typeof b.enabled==="boolean"&&typeof b.notice==="boolean"){
 if(connected&&b.enabled)await c.query("SELECT dumich_connect.guard_telegram_admin($1,NULL,NULL,false)",[b.chatId]);
 await c.query("SELECT dumich_telegram.configure_chat($1,$2,$3)",[b.chatId,b.enabled,b.notice]);
 }
 else if(path==="/v1/telegram/route"&&["safety","engineering","kitchen","service","warehouse","people","bar"].includes(b.department)&&typeof b.boardId==="string"&&typeof b.managerId==="string"){
 if(connected)await c.query("SELECT dumich_connect.guard_telegram_admin($1,$2::uuid,NULL,false)",[b.chatId,b.boardId]);
 const member=await c.query("SELECT 1 FROM jsonb_array_elements(dumich_tasks.people($1::uuid)) p WHERE p->>'actorId'=$2 AND p->>'boardRole' IN ('editor','owner')",[b.boardId,b.managerId]);
 if(member.rowCount!==1)return json({error:"unconfirmed_member"},403);
 await c.query("SELECT dumich_telegram.configure_route($1,$2,$3::uuid,$4)",[b.chatId,b.department,b.boardId,b.managerId]);
 }
 else if(path==="/v1/telegram/approve"&&typeof b.messageId==="string"&&typeof b.title==="string"&&b.title.trim()&&b.title.length<=200){
 const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
 if(b.confirm!==true||typeof b.send!=="boolean"||!uuid(b.boardId)||!uuid(b.objectId)||typeof b.managerId!=="string"||!b.managerId||
    typeof b.criterion!=="string"||!b.criterion.trim()||b.criterion.length>500||
    !["normal","high","critical"].includes(b.priority)||typeof b.dueDate!=="string"||!/^20\d{2}-\d{2}-\d{2}$/.test(b.dueDate)||
    !Number.isFinite(Date.parse(b.dueDate))||new Date(b.dueDate).toISOString().slice(0,10)!==b.dueDate)return json({error:"invalid_decision"},400);
 if(b.send&&(!connected||!dispatch))return json({error:"delivery_unavailable"},403);
 if(connected)await c.query("SELECT dumich_connect.guard_telegram_admin($1,NULL,$2,true)",[b.chatId,b.messageId]);
 const taskId=randomUUID(),digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
 // Bind the existing inbox approval and task_links to the same decision trigger as manual tasks.
 const key="decision."+digest([actor.tenantId,"telegram",b.chatId,b.messageId]);
 const plan={task:taskId,board:b.boardId,key,source:"manual",priority:b.priority,criterion:b.criterion.trim(),dueDate:b.dueDate,
  digest:digest([actor.id,b.objectId,b.boardId,b.managerId,b.title.trim(),b.priority,b.criterion.trim(),b.dueDate,b.send])};
 await c.query("SELECT set_config('app.task_plan',$1,true)",[JSON.stringify(plan)]);
 await c.query("SELECT dumich_telegram.approve_message($1,$2,$3::uuid,$4)",[b.chatId,b.messageId,taskId,b.title.trim()]);
 const target=await c.query(`SELECT 1 FROM dumich_tasks.tasks t JOIN dumich_tasks.boards d USING(tenant_id,board_id)
  WHERE t.tenant_id=$1 AND t.board_id=$2 AND t.task_id=$3 AND t.assignee_id=$4 AND d.object_id=$5 AND t.source_key=$6`,
  [actor.tenantId,b.boardId,taskId,b.managerId,b.objectId,key]);
 if(target.rowCount!==1)throw Object.assign(Error("route_changed"),{code:"42501"});
 if(b.send){
  const routes=(await c.query("SELECT dumich_connect.board_delivery_status($1) AS result",[b.boardId])).rows[0].result.routes.filter(r=>r.chatId===b.chatId);
  if(routes.length!==1||routes[0].connectionId!==b.connectionId||routes[0].revision!==b.revision)throw Object.assign(Error("ambiguous_route"),{code:"42501"});
  await c.query("SELECT dumich_connect.enqueue_board_delivery($1,$2,$3,$4,$5)",[b.boardId,taskId,routes[0].connectionId,b.chatId,routes[0].revision]);
 }
 return json({ok:true,taskId,queued:b.send});
 }
 else return json({error:"invalid_operation"},400);
 return json({ok:true});
 });}catch(e){if(e.code==="42501")return json({error:"forbidden"},403);if(e.code==="22023")return json({error:"invalid_operation"},400);throw e;}
}
