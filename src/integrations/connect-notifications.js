import {createHash,randomBytes} from "node:crypto";
import {PRODUCT} from "../../frontend/product-identity.js";
import {vaultFor} from "./connect-runtime.js";
const hash=v=>createHash("sha256").update(v).digest("hex");
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
export const notificationsEnabled=env=>env.DUMICH_CONNECT_ENABLED==="true"&&env.DUMICH_CONNECT_TELEGRAM_ENABLED==="true"&&env.DUMICH_TELEGRAM_ENABLED==="true"&&env.DUMICH_CONNECT_NOTIFY_ENABLED==="true";
export function parsePrivateCommand(update){
 const m=update?.message;
 if(m?.chat?.type!=="private"||m?.from?.is_bot!==false||!Number.isSafeInteger(m?.from?.id)||m.from.id<=0||m.chat.id!==m.from.id||typeof m.text!=="string")return null;
 if(m.text==="/stop")return {chatId:String(m.chat.id),operation:"stop",codeDigest:null};
 const match=/^\/start ([A-Za-z0-9_-]{43})$/.exec(m.text);
 return match?{chatId:String(m.chat.id),operation:"start",codeDigest:hash(match[1])}:null;
}
export async function handleNotifyRequest({request,path,pool,actor,env,json,readJson}){
 if(!notificationsEnabled(env))return json({error:"feature_disabled"},503);
 if(!["owner","admin","manager"].includes(actor.role))return json({error:"forbidden"},403);
 let op,k=null,b={},code;
 try{
 if(request.method==="GET"&&path==="/v1/telegram/notifications")op="list";
 else{
  const m=/^\/v1\/telegram\/notifications\/([0-9a-f-]{36})\/(enroll|stop|configure|disable)$/.exec(path);
  if(request.method!=="POST"||!m||!uuid(m[1]))return json({error:"not_found"},404);
  k=m[1];op=m[2];b=await readJson(request,4096);
  if(!b||typeof b!=="object"||Array.isArray(b))throw fail("invalid_request");
  if(op==="enroll"){if(b.confirm!==true)throw fail("confirmation_required");code=randomBytes(32).toString("base64url");b={digest:hash(code)};}
  if(op==="configure"){
   if(!["owner","admin"].includes(actor.role))throw fail("forbidden",403);
   if(typeof b.enabled!=="boolean"||typeof b.directorId!=="string"||!b.directorId.trim()||b.directorId.length>256||!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.reportTime)||!Number.isSafeInteger(b.reminderMinutes)||b.reminderMinutes<5||b.reminderMinutes>1440||!Number.isSafeInteger(b.escalationMinutes)||b.escalationMinutes<5||b.escalationMinutes>10080||!Number.isSafeInteger(b.revision)||b.revision<0)throw fail("invalid_config");
   b={directorId:b.directorId,enabled:b.enabled,reportTime:b.reportTime,reminderMinutes:b.reminderMinutes,escalationMinutes:b.escalationMinutes,revision:b.revision};
  }
  if(op==="disable"&&!["owner","admin"].includes(actor.role))throw fail("forbidden",403);
 }
 const c=await pool.connect();let discard;
 try{
 await c.query("BEGIN");await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
 const result=(await c.query("SELECT dumich_connect.notify_admin($1,$2::uuid,$3::jsonb) AS result",[op,k,JSON.stringify(b)])).rows[0]?.result;
 await c.query("COMMIT");
 return json(code?{...result,command:"/start "+code,expiresIn:600}:result);
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
 }catch(e){const status=e.status??({"42501":403,"40001":409,"23505":409,"23514":400,"22023":400,"22P02":400})[e.code]??503;return json({error:status===403?"forbidden":status===409?"configuration_changed":status===400?"invalid_notification_configuration":"notifications_unavailable"},status);}
}
export function formatNotification(data){
 const title=String(data.restaurant??"").replace(/[\x00-\x1f\x7f]/g," ").slice(0,200);
 const labels={assigned:"Вам назначено поручение",reminder:"Приближается срок поручения",overdue:"Срок поручения истёк",escalation:"Эскалация: поручение просрочено"};
 if(data.kind==="daily_report"){
  const s=data.stats;
  if(!s||!["total","open","overdue","done","createdToday"].every(k=>Number.isSafeInteger(s[k])&&s[k]>=0))throw fail("invalid_report");
  const flow=data.flow;
  if(flow&&(!["submitted","returned","completed","accepted"].every(k=>Number.isSafeInteger(flow[k])&&flow[k]>=0)||flow.accepted>flow.completed))throw fail("invalid_report");
  const events=flow?["События сегодня по доступным доскам с начала ведения журнала","На проверку: "+flow.submitted+" · возвратов: "+flow.returned,"Переходов в выполненные: "+flow.completed+" · из них принято: "+flow.accepted]:[];
  return [title,"Ежедневный операционный отчёт · "+data.localDay,"Часовой пояс: "+data.timezone,"Всего поручений: "+s.total,"Открыто: "+s.open,"Просрочено: "+s.overdue,"Выполнено (текущий статус): "+s.done,"Создано сегодня: "+s.createdToday,...events,"Снимок на момент отправки. Подробнее — в "+PRODUCT.workspace+"."].join("\n");
 }
 if(!Object.hasOwn(labels,data.kind)||!uuid(data.taskId)||!uuid(data.boardId))throw fail("invalid_task");
 return [title,labels[data.kind],"Доска: "+data.boardId,"Поручение: "+data.taskId,"Откройте раздел «Задачи и поручения» в "+PRODUCT.workspace+"."].join("\n");
}
export async function sendConnectedNotification({token,botId,chatId,text,fetchImpl=globalThis.fetch}){
 if(typeof token!=="string"||!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)||token.split(":")[0]!==botId||typeof chatId!=="string"||! /^[1-9][0-9]{0,19}$/.test(chatId)||typeof text!=="string"||text.length>4000||!text.trim())return {status:"failed"};
 try{
 const r=await fetchImpl("https://api.telegram.org/bot"+token+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chatId,text,link_preview_options:{is_disabled:true}}),redirect:"error",signal:AbortSignal.timeout(10000)});
 let data=null;const reader=r.body?.getReader();if(reader){const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();return {status:"uncertain"};}chunks.push(value);}data=JSON.parse(Buffer.concat(chunks).toString("utf8"));}finally{reader.releaseLock();}}
 if(r.ok&&data?.ok===true&&Number.isSafeInteger(data?.result?.message_id)&&data.result.message_id>0&&
  data.result.chat?.type==="private"&&String(data.result.chat.id)===chatId&&
  data.result.from?.is_bot===true&&String(data.result.from.id)===botId)
  return {status:"sent",messageId:data.result.message_id};
 if(r.status===429&&data?.ok===false)return {status:"retry",retryAfter:Math.max(1,Math.min(86400,Math.ceil(Number(data?.parameters?.retry_after)||60)))};
 if(r.status>=500||r.ok||!data)return {status:"uncertain"};
 return {status:"failed"};
 }catch{return {status:"uncertain"};}
}
export async function runConnectedNotifications({pool,env=process.env,fetchImpl=globalThis.fetch,limit=50}){
 if(!notificationsEnabled(env)||env.DUMICH_CONNECT_NOTIFY_WORKER_ENABLED!=="true"||env.DUMICH_DEPLOYMENT_ENV!=="dev")throw fail("feature_disabled",503);
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw fail("invalid_limit");
 const vault=vaultFor(env);
 const call=async(sql,params=[])=> (await pool.query(sql,params)).rows[0]?.result;
 const counts={planned:await call("SELECT dumich_connect.notify_plan() AS result"),sent:0,failed:0,uncertain:0,cancelled:0,retry:0};
 for(let i=0;i<limit;i++){
 const claim=await call("SELECT dumich_connect.notify_claim() AS result");if(!claim)break;
 const args=[claim.tenantId,claim.id,claim.claimId];let result;
 try{
 const payload=await call("SELECT dumich_connect.notify_payload_scoped($1,$2::uuid,$3::uuid) AS result",args);
 if(!payload)result={status:"cancelled"};
 else{
 const {scope,envelope,botId,chatId,data}=payload;
 if(scope.tenantId!==claim.tenantId||scope.provider!=="telegram")throw fail("invalid_scope");
 const {token}=vault.open(scope,envelope);
 const text=formatNotification(data);
 // Recheck after decryption; no external call when revoked, completed or reassigned.
 const current=await call("SELECT dumich_connect.notify_payload_scoped($1,$2::uuid,$3::uuid) AS result",args);
 if(!current||current.chatId!==chatId||current.botId!==botId||JSON.stringify(current.scope)!==JSON.stringify(scope)||JSON.stringify(current.envelope)!==JSON.stringify(envelope))result={status:"cancelled"};
 else result=await sendConnectedNotification({token,botId,chatId,text:data.kind==="daily_report"?formatNotification(current.data):text,fetchImpl});
 }
 }catch{result={status:"failed"};}
 const finished=await call("SELECT dumich_connect.notify_finish_verified($1,$2::uuid,$3::uuid,$4,$5,$6::bigint) AS result",[...args,result.status,result.retryAfter??60,result.messageId??null]);
 if(!finished)counts.uncertain++;else counts[result.status]++;
 }
 return counts;
}
