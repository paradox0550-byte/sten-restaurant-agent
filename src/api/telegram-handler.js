import {timingSafeEqual,randomUUID} from "node:crypto";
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
export async function telegramAdmin({request,path,pool,actor,json,readJson,connected=false,dispatch=false}){
 if(!["owner","admin"].includes(actor.role))return json({error:"forbidden"},403);
 try{return await tx(pool,actor,async c=>{
 const active=await c.query("SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=$1 AND auth_user_id=$2 AND status='active' AND role IN ('owner','admin')",[actor.tenantId,actor.id]);if(active.rowCount!==1)return json({error:"forbidden"},403);
 if(request.method==="GET"&&path==="/v1/telegram")return json({chats:(await c.query("SELECT chat_id,enabled,notice_confirmed FROM dumich_telegram.chats WHERE tenant_id=$1",[actor.tenantId])).rows,routes:(await c.query("SELECT chat_id,department,board_id,manager_id FROM dumich_telegram.routes WHERE tenant_id=$1",[actor.tenantId])).rows,inbox:(await c.query("SELECT chat_id,message_id,department,priority FROM dumich_telegram.inbox WHERE tenant_id=$1 AND review_status='pending' ORDER BY received_at DESC LIMIT 100",[actor.tenantId])).rows});
 if(request.method!=="POST")return json({error:"method_not_allowed"},405);
 const b=await readJson(request,16384);if(!b||typeof b.chatId!=="string"||!/^-[0-9]{1,20}$/.test(b.chatId))return json({error:"invalid_chat"},400);
 if(path==="/v1/telegram/chat"&&typeof b.enabled==="boolean"&&typeof b.notice==="boolean"){
 if(connected&&b.enabled)await c.query("SELECT dumich_connect.guard_telegram_admin($1,NULL,NULL,false)",[b.chatId]);
 await c.query("SELECT dumich_telegram.configure_chat($1,$2,$3)",[b.chatId,b.enabled,b.notice]);
 }
 else if(path==="/v1/telegram/route"&&["safety","engineering","kitchen","service","warehouse","people","bar"].includes(b.department)&&typeof b.boardId==="string"&&typeof b.managerId==="string"){
 if(connected)await c.query("SELECT dumich_connect.guard_telegram_admin($1,$2::uuid,NULL,false)",[b.chatId,b.boardId]);
 await c.query("SELECT dumich_telegram.configure_route($1,$2,$3::uuid,$4)",[b.chatId,b.department,b.boardId,b.managerId]);
 }
 else if(path==="/v1/telegram/approve"&&typeof b.messageId==="string"&&typeof b.title==="string"&&b.title.trim()&&b.title.length<=200){
 if(b.send===true){
  if(!connected||!dispatch||!b.managerId||!b.boardId)return json({error:"delivery_unavailable"},403);
  const taskId=randomUUID();
  await c.query("SELECT dumich_connect.approve_and_enqueue($1,$2,$3::uuid,$4)",[b.chatId,b.messageId,taskId,b.title.trim()]);
  const target=await c.query("SELECT 1 FROM dumich_tasks.tasks WHERE tenant_id=$1 AND board_id=$2 AND task_id=$3 AND assignee_id=$4",[actor.tenantId,b.boardId,taskId,b.managerId]);
  if(target.rowCount!==1)throw Object.assign(Error("route_changed"),{code:"42501"});
 }
 else {if(connected)await c.query("SELECT dumich_connect.guard_telegram_admin($1,NULL,$2,true)",[b.chatId,b.messageId]);await c.query("SELECT dumich_telegram.approve_message($1,$2,$3::uuid,$4)",[b.chatId,b.messageId,randomUUID(),b.title.trim()]);}
 }
 else return json({error:"invalid_operation"},400);
 return json({ok:true});
 });}catch(e){if(e.code==="42501")return json({error:"forbidden"},403);throw e;}
}
