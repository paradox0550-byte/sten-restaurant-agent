import {createHash,createHmac,timingSafeEqual,randomUUID} from "node:crypto";
const sha=s=>createHash("sha256").update(s).digest("hex");
const isGroup=m=>["group","supergroup"].includes(m?.chat?.type)&&Number.isSafeInteger(m.chat.id)&&m.chat.id<0;
const human=f=>f?.is_bot===false&&Number.isSafeInteger(f.id)&&f.id>0;
const validId=n=>Number.isSafeInteger(n)&&n>0;
const today=now=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
const clean=s=>typeof s==="string"&&s.length>=1&&s.length<=200&&!/[\r\n\x00-\x1f|]/.test(s)&&s.trim()===s;
const dateOk=(s,now)=>/^20\d{2}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s&&s>=today(now);
const nickOk=s=>/^[a-z0-9_]{5,32}$/.test(s);
export const isGroupTaskCommand=m=>typeof m?.text==="string"&&/^\/task(?:_confirm)?(?:@[A-Za-z0-9_]{5,32})?(?:\s|$)/.test(m.text);
export const groupTaskCallback=q=>q?.data==="d3:confirm";
function fields(nick,due,title,criterion,now){nick=nick.toLowerCase();return nickOk(nick)&&dateOk(due,now)&&clean(title)&&clean(criterion)?{nick,due,title,criterion}:null;}
export function parseGroupTask(text,now=Date.now()){
 const m=/^\/task(?:@([A-Za-z0-9_]{5,32}))?\s+@([A-Za-z0-9_]{5,32})\s*\|\s*(20\d{2}-\d{2}-\d{2})\s*\|\s*([^|\r\n]+)\s*\|\s*([^|\r\n]+)$/.exec(text);
 if(!m||(m[1]&&m[1].toLowerCase()!=="dumichbot"))return null;
 return fields(m[2],m[3],m[4].trim(),m[5].trim(),now);
}
const signed=(secret,id,chat,sender,ctx,f,expiry,origin)=>createHmac("sha256",secret).update(JSON.stringify([id,chat,sender,ctx.tenant,ctx.actor,ctx.board,ctx.object,ctx.bot,ctx.revision,f.nick,f.due,f.title,f.criterion,expiry,origin])).digest("base64url");
const auth=(db,id,secret,chat,sender,nick)=>db.query("SELECT dumich_connect.group_task_context($1::uuid,$2,$3,$4,$5) AS result",[id,sha(secret),chat,sender,nick]).then(r=>r.rows[0]?.result);
const preview=(f,code)=>["DUMICH · Черновик поручения","Исполнитель: @"+f.nick,"Срок (МСК): "+f.due,"Поручение: "+f.title,"Критерий: "+f.criterion,"Код: "+code,"Подтвердите кнопкой или ответом /task_confirm в течение 10 минут."].join("\n");
function parsePreview(text,now){
 const m=/^DUMICH · Черновик поручения\nИсполнитель: @([a-z0-9_]{5,32})\nСрок \(МСК\): (20\d{2}-\d{2}-\d{2})\nПоручение: ([^\r\n]+)\nКритерий: ([^\r\n]+)\nКод: (\d{13})\.(\d{1,16})\.([A-Za-z0-9_-]{43})\nПодтвердите кнопкой или ответом \/task_confirm в течение 10 минут\.$/.exec(text||"");
 if(!m)return null;const f=fields(m[1],m[2],m[3],m[4],now),expiry=Number(m[5]),origin=Number(m[6]);return f&&validId(origin)&&expiry>=now&&expiry<=now+600000?{f,expiry,origin,mac:m[7]}:null;
}
export async function handleGroupTask({pool,id,secret,update,json,now=Date.now()}){
 const q=groupTaskCallback(update?.callback_query)?update.callback_query:null,m=q?q.message:update?.message;
 if(!isGroup(m)||!human(q?q.from:m.from)||!validId(m.message_id)||!Number.isSafeInteger(update.update_id)||update.update_id<0||m.sender_chat)return json({ok:true});
 const sender=String((q?q.from:m.from).id),chat=String(m.chat.id);
 const confirming=!!q||/^\/task_confirm(?:@DumichBot)?$/i.test(m.text||"");
 if(!confirming){
  const f=parseGroupTask(m.text,now);if(!f)return json({ok:true});
  const ctx=await auth(pool,id,secret,chat,sender,f.nick);if(!ctx)return json({ok:true});
  const expiry=now+600000,origin=m.message_id,mac=signed(secret,id,chat,sender,ctx,f,expiry,origin);
  return json({method:"sendMessage",chat_id:chat,text:preview(f,expiry+"."+origin+"."+mac),reply_parameters:{message_id:origin},reply_markup:{inline_keyboard:[[{text:"Подтвердить поручение",callback_data:"d3:confirm"}]]}});
 }
 const card=q?m:m.reply_to_message;
 if(!isGroup(card)||String(card.chat.id)!==chat||card.from?.is_bot!==true||!validId(card.from.id)||!validId(card.message_id))return json({ok:true});
 if(q&&(typeof q.id!=="string"||!/^[-_a-zA-Z0-9]{1,128}$/.test(q.id)))return json({ok:true});
 const p=parsePreview(card.text,now);if(!p)return json({ok:true});
 const c=await pool.connect();let discard;
 try{
  await c.query("BEGIN");
  const ctx=await auth(c,id,secret,chat,sender,p.f.nick);
  const mac=ctx?signed(secret,id,chat,sender,ctx,p.f,p.expiry,p.origin):"";
  if(!ctx||ctx.bot!==String(card.from.id)||mac.length!==p.mac.length||!timingSafeEqual(Buffer.from(mac),Buffer.from(p.mac))){await c.query("ROLLBACK");return json({ok:true});}
  const {f}=p,key="decision."+sha(JSON.stringify(["telegram.group.task",ctx.tenant,id,chat,sender,p.origin]));
  const fingerprint=sha(JSON.stringify([ctx.actor,ctx.board,ctx.object,ctx.revision,f]));
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[ctx.tenant,ctx.actor]);
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[key]);
  const prev=(await c.query("SELECT task_id AS id,audit_data->>'digest' AS digest FROM dumich_tasks.tasks WHERE tenant_id=$1 AND board_id=$2 AND source_key=$3",[ctx.tenant,ctx.board,key])).rows[0];
  let duplicate=!!prev;
  if(prev&&prev.digest!==fingerprint){await c.query("ROLLBACK");return json({ok:true});}
  if(!prev){
   const task=randomUUID();
   await c.query("SELECT set_config('app.task_plan',$1,true)",[JSON.stringify({task,board:ctx.board,key,digest:fingerprint,source:"manual",dueDate:f.due,criterion:f.criterion,priority:"normal"})]);
   await c.query("SELECT dumich_tasks.create_task($1::uuid,$2::uuid,$3,$4)",[ctx.board,task,f.title,ctx.actor]);
   await c.query("SELECT dumich_connect.enqueue_external_delivery($1::uuid,$2::uuid,$3::uuid,$4,$5::bigint,$6)",[ctx.board,task,id,chat,ctx.revision,f.nick]);
  }
  await c.query("COMMIT");
  const text=duplicate?"Поручение уже зарегистрировано.":"Поручение создано и поставлено в очередь Telegram.";
  return json(q?{method:"answerCallbackQuery",callback_query_id:q.id,text}:{method:"sendMessage",chat_id:chat,text,reply_parameters:{message_id:m.message_id}});
 }catch(e){try{await c.query("ROLLBACK");}catch(err){discard=err;}if(e.code==="42501")return json({ok:true});throw e;}finally{c.release(discard);}
}
