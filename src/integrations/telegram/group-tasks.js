import {createHash,createHmac,timingSafeEqual,randomUUID} from "node:crypto";
const sha=s=>createHash("sha256").update(s).digest("hex");
const isGroup=m=>["group","supergroup"].includes(m?.chat?.type)&&Number.isSafeInteger(m.chat.id)&&m.chat.id<0;
const human=f=>f?.is_bot===false&&Number.isSafeInteger(f.id)&&f.id>0;
const validId=n=>Number.isSafeInteger(n)&&n>0;
const today=now=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
const clean=s=>typeof s==="string"&&s.length>=1&&s.length<=200&&!/[\r\n\x00-\x1f|]/.test(s)&&s.trim()===s;
const dateOk=(s,now)=>/^20\d{2}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s&&s>=today(now);
const timeOk=s=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const nickOk=s=>/^[a-z0-9_]{5,32}$/.test(s);
const deadline=(f,now)=>dateOk(f.due,now)&&(!f.time||timeOk(f.time)&&Date.parse(f.due+"T"+f.time+":00+03:00")>now);
export const isGroupTaskCommand=m=>typeof m?.text==="string"&&/^\/tasks?(?:_confirm)?(?:@DumichBot)?(?:\s|$)/i.test(m.text);
export const groupTaskCallback=q=>typeof q?.data==="string"&&(/^d4:[cx]:/.test(q.data)||q.data==="d3:confirm");
function fields(nick,due,time,title,criterion,now){const f={nick:nick.toLowerCase(),due,time:time||null,title,criterion};return nickOk(f.nick)&&clean(title)&&clean(criterion)&&deadline(f,now)?f:null;}
export function parseGroupTask(text,now=Date.now()){
 const m=/^\/tasks?(?:@DumichBot)?\s+@([A-Za-z0-9_]{5,32})\s+(.+)$/i.exec(text);
 if(!m)return null;
 const body=m[2].trim();
 if(body.startsWith("|")){
  const x=/^\|\s*(20\d{2}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\s*\|\s*([^|\r\n]+)\s*\|\s*([^|\r\n]+)$/.exec(body);
  if(!x)return null;
  let time=x[2]||null;
  const times=[...x[3].matchAll(/(?:^|\s)(?:к|до|в)\s+(\d{1,2}:\d{2})(?=\s|$|[.,])/gi)].map(y=>y[1].padStart(5,"0"));
  if(!time&&times.length===1)time=times[0];
  return fields(m[1],x[1],time,x[3].trim(),x[4].trim(),now);
 }
 // Deliberately limited natural-language grammar: explicit command, single recipient, today/tomorrow or ISO date.
 // No date guessing from ordinary discussion.
 const matches=[...body.matchAll(/(?:^|\s)(сегодня|завтра|20\d{2}-\d{2}-\d{2})(?:\s+(?:в|к|до)\s+(\d{1,2}:\d{2}))?(?=\s|$|[.,])/gi)];
 if(matches.length!==1)return null;
 const match=matches[0],word=match[1].toLowerCase();
 const due=word==="сегодня"?today(now):word==="завтра"?new Date(Date.parse(today(now))+86400000).toISOString().slice(0,10):word;
 const title=(body.slice(0,match.index)+" "+body.slice(match.index+match[0].length)).replace(/\s+/g," ").trim().replace(/^[,.\s]+|[,.\s]+$/g,"");
 if(/@[A-Za-z0-9_]|[|]/.test(title))return null;
 return fields(m[1],due,match[2]?.padStart(5,"0"),title,"Предоставить результат руководителю",now);
}
const auth=(db,id,secret,chat,sender,nick)=>db.query("SELECT dumich_connect.group_task_context($1::uuid,$2,$3,$4,$5) AS result",[id,sha(secret),chat,sender,nick]).then(r=>r.rows[0]?.result);
const sign=(secret,id,chat,sender,ctx,f,expiry,origin,op)=>createHmac("sha256",secret).update(JSON.stringify([id,chat,sender,ctx.tenant,ctx.actor,ctx.board,ctx.object,ctx.objectName,ctx.bot,ctx.revision,f.nick,f.due,f.time,f.title,f.criterion,expiry,origin,op])).digest().subarray(0,16);
function callback(secret,id,chat,sender,ctx,f,expiry,origin,op){
 const b=Buffer.alloc(36);
 b.writeBigInt64BE(BigInt(chat),0);b.writeBigUInt64BE(BigInt(origin),8);b.writeUInt32BE(expiry,16);
 sign(secret,id,chat,sender,ctx,f,expiry,origin,op).copy(b,20);
 return "d4:"+op+":"+b.toString("base64url");
}
function readCallback(data,now){
 const m=/^d4:([cx]):([A-Za-z0-9_-]{48})$/.exec(data||"");if(!m)return null;
 const b=Buffer.from(m[2],"base64url");if(b.length!==36)return null;
 const chat=b.readBigInt64BE(0).toString(),origin=Number(b.readBigUInt64BE(8)),expiry=b.readUInt32BE(16);
 if(!Number.isSafeInteger(Number(chat))||Number(chat)>=0||!validId(origin)||expiry<Math.floor(now/1000)||expiry>Math.floor(now/1000)+600)return null;
 return {chat,origin,expiry,op:m[1],mac:b.subarray(20)};
}
const preview=(ctx,f)=>["Dumich COO · Подтвердите поручение","Объект: "+ctx.objectName,"Исполнитель: @"+f.nick,"Срок (МСК): "+f.due+(f.time?" "+f.time:""),"Поручение: "+f.title,"Критерий: "+f.criterion,"После подтверждения поручение будет направлено в рабочую группу."].join("\n");
function parsePreview(text,now){
 const m=/^Dumich COO · Подтвердите поручение\nОбъект: ([^\r\n]+)\nИсполнитель: @([a-z0-9_]{5,32})\nСрок \(МСК\): (20\d{2}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?\nПоручение: ([^\r\n]+)\nКритерий: ([^\r\n]+)\nПосле подтверждения поручение будет направлено в рабочую группу\.$/.exec(text||"");
 if(!m)return null;const f=fields(m[2],m[3],m[4],m[5],m[6],now);return f?{objectName:m[1],f}:null;
}
export async function handleGroupTask({pool,id,secret,update,json,now=Date.now()}){
 const q=groupTaskCallback(update?.callback_query)?update.callback_query:null,m=q?q.message:update?.message;
 if(!m||!human(q?q.from:m.from)||!validId(m.message_id)||!Number.isSafeInteger(update.update_id)||update.update_id<0||m.sender_chat)return json({ok:true});
 const sender=String((q?q.from:m.from).id);
 if(!q){
  if(!isGroup(m))return json({ok:true});
  const f=parseGroupTask(m.text,now);if(!f)return json({ok:true});
  const chat=String(m.chat.id),ctx=await auth(pool,id,secret,chat,sender,f.nick);if(!ctx)return json({ok:true});
  const expiry=Math.floor(now/1000)+600,origin=m.message_id;
  // Telegram webhook response targets the linked director's PRIVATE chat only.
  return json({method:"sendMessage",chat_id:sender,text:preview(ctx,f),reply_markup:{inline_keyboard:[[{text:"Подтвердить",callback_data:callback(secret,id,chat,sender,ctx,f,expiry,origin,"c")},{text:"Отменить",callback_data:callback(secret,id,chat,sender,ctx,f,expiry,origin,"x")}]]}});
 }
 if(typeof q.id!=="string"||!/^[-_a-zA-Z0-9]{1,128}$/.test(q.id))return json({ok:true});
 const answer=text=>json({method:"answerCallbackQuery",callback_query_id:q.id,text});
 // Old public previews must never create a task after this release.
 if(q.data==="d3:confirm")return answer("Черновик устарел. Отправьте поручение заново.");
 if(m.chat?.type!=="private"||String(m.chat.id)!==sender||m.from?.is_bot!==true||!validId(m.from.id))return json({ok:true});
 const p=readCallback(q.data,now),card=parsePreview(m.text,now);
 if(!p||!card)return answer("Черновик устарел. Отправьте поручение заново.");
 const c=await pool.connect();let discard;
 try{
  await c.query("BEGIN");
  const ctx=await auth(c,id,secret,p.chat,sender,card.f.nick);
  const mac=ctx?sign(secret,id,p.chat,sender,ctx,card.f,p.expiry,p.origin,p.op):Buffer.alloc(0);
  if(!ctx||ctx.bot!==String(m.from.id)||ctx.objectName!==card.objectName||mac.length!==p.mac.length||!timingSafeEqual(mac,p.mac)){await c.query("ROLLBACK");return json({ok:true});}
  const {f}=card,key="decision."+sha(JSON.stringify(["telegram.group.task",ctx.tenant,id,p.chat,sender,p.origin]));
  const fingerprint=sha(JSON.stringify([ctx.actor,ctx.board,ctx.object,ctx.revision,f]));
  const claimed=(await c.query("SELECT dumich_connect.claim_group_task($1::uuid,$2,$3,$4,$5,$6,$7,$8) AS claimed",[id,sha(secret),p.chat,sender,f.nick,ctx.bot,String(p.origin),String(update.update_id)])).rows[0]?.claimed;
  if(claimed!==true){await c.query("ROLLBACK");return answer("Поручение уже обработано или отменено.");}
  if(p.op==="x"){await c.query("COMMIT");return answer("Поручение отменено.");}
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[ctx.tenant,ctx.actor]);
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[key]);
  const prev=(await c.query("SELECT task_id AS id,audit_data->>'digest' AS digest FROM dumich_tasks.tasks WHERE tenant_id=$1 AND board_id=$2 AND source_key=$3",[ctx.tenant,ctx.board,key])).rows[0];
  if(prev&&prev.digest!==fingerprint){await c.query("ROLLBACK");return answer("Поручение уже зарегистрировано.");}
  if(!prev){
   const task=randomUUID();
   await c.query("SELECT set_config('app.task_plan',$1,true)",[JSON.stringify({task,board:ctx.board,key,digest:fingerprint,source:"manual",dueDate:f.due,...(f.time?{dueTime:f.time}:{}),criterion:f.criterion,priority:"normal"})]);
   await c.query("SELECT dumich_tasks.create_task($1::uuid,$2::uuid,$3,$4)",[ctx.board,task,f.title,ctx.actor]);
   await c.query("SELECT dumich_connect.enqueue_external_delivery($1::uuid,$2::uuid,$3::uuid,$4,$5::bigint,$6)",[ctx.board,task,id,p.chat,ctx.revision,f.nick]);
  }
  await c.query("COMMIT");
  return answer(prev?"Поручение уже зарегистрировано.":"Поручение создано и поставлено в очередь Telegram.");
 }catch(e){try{await c.query("ROLLBACK");}catch(err){discard=err;}if(e.code==="42501")return answer("Доступ изменился. Проверьте настройки.");throw e;}finally{c.release(discard);}
}
