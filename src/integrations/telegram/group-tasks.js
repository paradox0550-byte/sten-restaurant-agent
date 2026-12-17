import {createHash,createHmac,timingSafeEqual,randomUUID} from "node:crypto";
const sha=s=>createHash("sha256").update(s).digest("hex");
const isGroup=m=>["group","supergroup"].includes(m?.chat?.type)&&Number.isSafeInteger(m.chat.id)&&m.chat.id<0;
const human=f=>f?.is_bot===false&&Number.isSafeInteger(f.id)&&f.id>0;
const validId=n=>Number.isSafeInteger(n)&&n>0;
const today=now=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
const clean=s=>typeof s==="string"&&s.length>=1&&s.length<=200&&!/[\r\n\x00-\x1f|]/.test(s)&&s.trim()===s;
const dateOk=(s,now)=>/^20\d{2}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s&&s>=today(now);
const timeOk=s=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const idNick=s=>/^id_[1-9][0-9]{0,19}$/.test(s);
const nickOk=s=>/^[a-z0-9_]{5,32}$/.test(s);
const deadline=(f,now)=>dateOk(f.due,now)&&(!f.time||timeOk(f.time)&&Date.parse(f.due+"T"+f.time+":00+03:00")>now);
export const isGroupTaskCommand=m=>typeof m?.text==="string"&&/^\/tasks?(?:_confirm)?(?:@DumichBot)?(?:\s|$)/i.test(m.text);
export const groupTaskCallback=q=>typeof q?.data==="string"&&(/^d4:[cx]:/.test(q.data)||q.data==="d3:confirm");
function fields(nick,due,time,title,criterion,now){const f={nick:nick.toLowerCase(),due,time:time||null,title,criterion};return nickOk(f.nick)&&clean(title)&&clean(criterion)&&deadline(f,now)?f:null;}
const weekdays={"понедельника":1,"понедельник":1,"вторника":2,"вторник":2,"среды":3,"среду":3,"четверга":4,"четверг":4,"пятницы":5,"пятницу":5,"субботы":6,"субботу":6,"воскресенья":0,"воскресенье":0};
const addDays=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const normalizeTime=s=>s?s.padStart(5,"0"):null;
function commandParts(text){
 if(typeof text!=="string"||text.length>2000)return null;
 return /^\/tasks?(?:@DumichBot)?\s+@([A-Za-z0-9_]{5,32})\s+([\s\S]+)$/i.exec(text);
}
export function parseGroupTask(text,now=Date.now()){
 const m=commandParts(text);
 if(!m)return null;
 const raw=m[2].trim();
 if(raw.startsWith("|")){
  const x=/^\|\s*(20\d{2}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\s*\|\s*([^|\r\n]+)\s*\|\s*([^|\r\n]+)$/.exec(raw);
  if(!x)return null;
  let time=x[2]||null;
  const times=[...x[3].matchAll(/(?:^|\s)(?:к|до|в)\s+(\d{1,2}:\d{2})(?=\s|$|[.,])/gi)].map(y=>normalizeTime(y[1]));
  if(!time&&times.length===1)time=times[0];
  return fields(m[1],x[1],time,x[3].trim(),x[4].trim(),now);
 }
 // Flatten line breaks only in natural-language commands. Retain management context.
 const body=raw.replace(/\r?\n+/g,"; ").replace(/\s+/g," ").trim();
 if(/@[A-Za-z0-9_]|[|]/.test(body))return null;
 // A bare weekday in a description is not a deadline. Only an explicit preposition qualifies.
 const re=/(?:^|[\s;,])(?:(?:(?:до|к|в|на)\s+)?(сегодня|завтра|послезавтра|20\d{2}-\d{2}-\d{2})|(?:до|к|в|на)\s+(понедельника|понедельник|вторника|вторник|среды|среду|четверга|четверг|пятницы|пятницу|субботы|субботу|воскресенья|воскресенье))(?:\s+включительно)?(?:\s+(?:в|к|до)\s+(\d{1,2}:\d{2}))?(?=\s|$|[.,;])/gi;
 const matches=[...body.matchAll(re)];
 if(matches.length!==1)return null;
 const match=matches[0],word=(match[1]||match[2]).toLowerCase(),base=today(now);
 const due=word==="сегодня"?base:word==="завтра"?addDays(base,1):word==="послезавтра"?addDays(base,2):match[2]?addDays(base,(weekdays[word]-new Date(base).getUTCDay()+7)%7):word;
 let rest=body.slice(0,match.index)+" "+body.slice(match.index+match[0].length);
 const times=[...rest.matchAll(/(?:^|[\s;,])(?:к|до|в)\s+(\d{1,2}:\d{2})(?=\s|$|[.,;])/gi)];
 if(times.length+(match[3]?1:0)>1)return null;
 let time=normalizeTime(match[3]);
 if(times.length===1){
  time=normalizeTime(times[0][1]);rest=rest.slice(0,times[0].index)+" "+rest.slice(times[0].index+times[0][0].length);
 }
 const title=rest.replace(/\s+/g," ").replace(/^[,.;\s]+|[,.;\s]+$/g,"").trim();
 if(!title)return null;
 return fields(m[1],due,time,title,"Предоставить результат руководителю",now);
}
const auth=(db,id,secret,chat,sender,nick)=>db.query("SELECT dumich_connect.group_task_context($1::uuid,$2,$3,$4,$5) AS result",[id,sha(secret),chat,sender,nick]).then(r=>r.rows[0]?.result);
const sign=(secret,id,chat,sender,ctx,f,expiry,origin,op)=>createHmac("sha256",secret).update(JSON.stringify([id,chat,sender,ctx.tenant,ctx.actor,ctx.board,ctx.object,ctx.objectName,ctx.bot,ctx.revision,f.nick,f.due,f.time,f.title,f.criterion,expiry,origin,op,...(f.recipientLabel?[f.recipientLabel]:[])])).digest().subarray(0,16);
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
const preview=(ctx,f)=>["Dumich COO · Подтвердите поручение","Объект: "+ctx.objectName,"Исполнитель: "+(f.recipientLabel?f.recipientLabel+" (ID "+f.nick.slice(3)+")":"@"+f.nick),"Срок (МСК): "+f.due+(f.time?" "+f.time:""),"Поручение: "+f.title,"Критерий: "+f.criterion,"После подтверждения поручение будет направлено в рабочую группу."].join("\n");
function parsePreview(text,now){
 const m=/^Dumich COO · Подтвердите поручение\nОбъект: ([^\r\n]+)\nИсполнитель: (@[a-z0-9_]{5,32}|[^\r\n]+ \(ID [1-9][0-9]{0,19}\))\nСрок \(МСК\): (20\d{2}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?\nПоручение: ([^\r\n]+)\nКритерий: ([^\r\n]+)\nПосле подтверждения поручение будет направлено в рабочую группу\.$/.exec(text||"");
 if(!m)return null;const person=/^(.+) \(ID ([1-9][0-9]{0,19})\)$/.exec(m[2]),nick=person?"id_"+person[2]:m[2].slice(1);const f=fields(nick,m[3],m[4],m[5],m[6],now);if(!f||person&&!clean(person[1])||idNick(nick)!==Boolean(person))return null;if(person)f.recipientLabel=person[1];return {objectName:m[1],f};
}
// Aliases are routing shortcuts, not permissions. Existing board remains canonical.
const privateAliases={"тед":["Ресторан Тед","ТЕД"],"дельта":["Ресторан Тед","Дельта"],"бистро":["Ресторан Тед","Бистро"],"грандфуд":["Гранд Фуд","ГрандФуд"],"фарш":["Гранд Фуд","ФАРШ"],"азия":["Гранд Фуд","Азия"],"азиатскийквартал":["Гранд Фуд","Азия"]};
const privatePrefix="Dumich COO · Уточнение поручения";
const normalizeName=s=>s.toLowerCase().replace(/ё/g,"е").replace(/[—–]/g," ").replace(/\s+/g," ").trim().replace(/^давит$/,"давид");
const tagPrompt="Куда отправить? #ТЕД, #Дельта, #Бистро, #ГрандФуд, #Фарш или #Азия.";
export function resolvePrivateTask(body,routes,now=Date.now()){
 if(typeof body!=="string"||body.length>1000)return {question:"Сократите текст поручения до 1000 символов.",restart:true};
 const tags=[...body.matchAll(/(?:^|\s)#([\p{L}\p{N}_]+)(?=\s|$|[.,;])/gu)];
 if(tags.length!==1)return {question:tagPrompt,restart:tags.length>1};
 const tag=privateAliases[tags[0][1].toLowerCase().replace(/_/g,"")];
 if(!Array.isArray(tag))return {question:"Неизвестный хештег. "+tagPrompt,restart:true};
 const scoped=routes.filter(r=>r.objectName===tag[0]),chats=[...new Set(scoped.map(r=>r.chat))];
 if(chats.length!==1)return {question:"Нет однозначного разрешённого маршрута. Проверьте привязку группы и доски.",restart:true};
 let rest=(body.slice(0,tags[0].index)+" "+body.slice(tags[0].index+tags[0][0].length)).trim().replace(/^[,.;\s]+/g,"");
 // Accept repeated leading copies of the same username, but never merge different recipients.
 const first=/^(@[A-Za-z0-9_]{5,32})(?=\s|$|[,;:])/u.exec(rest);
 if(first){
  const nick=first[1].slice(1).toLowerCase();
  if(!scoped.some(r=>r.nick===nick))return {question:first[1]+" не зарегистрирован как исполнитель в выбранной группе. Добавьте сотрудника в реестр Гранд Фуд или ТЕД (по выбранному объекту), затем отправьте поручение заново.",restart:true};
  let tail=rest.slice(first[0].length).replace(/^[,;:\s]+/g,""),next;
  while((next=/^(@[A-Za-z0-9_]{5,32})(?=\s|$|[,;:])/u.exec(tail))&&next[1].toLowerCase()===first[1].toLowerCase())tail=tail.slice(next[0].length).replace(/^[,;:\s]+/g,"");
  if(!tail)return {question:"Что нужно сделать? Ответьте текстом поручения и сроком."};
  if(next&&next[1].toLowerCase()!==first[1].toLowerCase())return {question:"Указаны разные исполнители. Отправьте отдельное поручение для каждого.",restart:true};
  rest=first[1]+" "+tail;
 }
 // Exact registered display name before a comma/colon wins over the first-name shortcut.
 const nameAndTask=/^([^@,:\r\n]{1,120})[,:]\s*([\s\S]+)$/u.exec(rest);
 const exact=nameAndTask?scoped.filter(r=>normalizeName(r.name)===normalizeName(nameAndTask[1])):[];
 const lead=exact.length?nameAndTask:/^(@[A-Za-z0-9_]{5,32}|[\p{L}][\p{L}-]*)(?:\s*[,:\-–—]\s*|\s+)([\s\S]+)$/u.exec(rest);
 const candidates=exact.length?exact:lead?scoped.filter(r=>lead[1][0]==="@"?r.nick===lead[1].slice(1).toLowerCase():normalizeName(r.name.split(/\s+/)[0])===normalizeName(lead[1])):[];
 if(candidates.length>1)return {question:"Найдено несколько исполнителей с этим именем: "+candidates.map(r=>r.name).join("; ")+". Отправьте поручение заново с полным именем и запятой либо @username.",restart:true};
 if(candidates.length!==1)return {question:"Кто исполнитель? Ответьте его @username или точным зарегистрированным именем.",prepend:true};
 const r=candidates[0],f=parseGroupTask("/task @"+r.nick+" "+lead[2],now);
 if(!f)return {question:"Уточните срок (например, завтра до 13:00). Если срок уже указан, отправьте новое поручение с одной однозначной датой.",restart:/(?:сегодня|завтра|послезавтра|20\d{2}-\d{2}-\d{2}|(?:до|к|в|на)\s+(?:понедельник|вторник|сред|четверг|пятниц|суббот|воскресень))/i.test(lead[2])};
 const complete={...f,...(idNick(r.nick)?{recipientLabel:r.name}:{}),title:"#"+tag[1]+" "+f.title};
 if(!clean(complete.title)||complete.recipientLabel&&!clean(complete.recipientLabel))return {question:"Сократите название поручения до 200 символов.",restart:true};
 return {route:r,f:complete};
}
function unavailable(json,sender,outcome){
 outcome("task_delivery_unavailable");
 return json({method:"sendMessage",chat_id:sender,text:"Не удалось проверить кнопки Telegram или право бота писать в группу. Проверьте /setup и отправьте поручение заново. Задача не создана."});
}
export async function handlePrivateTask({pool,id,secret,update,json,now=Date.now(),ready,outcome=()=>{}}){
 const m=update?.message;
 if(m?.chat?.type!=="private"||!human(m.from)||String(m.chat.id)!==String(m.from.id)||!validId(m.message_id)||m.message_id>=2**52||!Number.isSafeInteger(update.update_id)||update.update_id<0||m.sender_chat||typeof m.text!=="string")return json({ok:true});
 let body=m.text.trim();
 if(/^\/(?!tasks?(?:@DumichBot)?(?:\s|$))/i.test(body))return json({ok:true});
 body=body.replace(/^\/tasks?(?:@DumichBot)?(?:\s+|$)/i,"").trim();
 const sender=String(m.from.id);
 const routes=(await pool.query("SELECT dumich_connect.private_task_routes($1::uuid,$2,$3) AS result",[id,sha(secret),sender])).rows[0]?.result;
 if(!Array.isArray(routes)||routes.length===0)return json({ok:true});
 if(!body)return json({method:"sendMessage",chat_id:sender,text:"Напишите поручение обычным языком. Например: #Дельта Давид, переделать меню завтра до 13:00. До подтверждения ничего не отправляется."});
 const reply=m.reply_to_message;
 if(reply?.from?.is_bot===true&&routes.some(r=>r.bot===String(reply.from.id))&&Number.isSafeInteger(reply.date)&&reply.date<=Math.floor(now/1000)+5&&reply.date>=Math.floor(now/1000)-600&&typeof reply.text==="string"&&reply.text.startsWith(privatePrefix+"\n")&&reply.text.includes("\nИсходный текст:\n")){
  const original=reply.text.split("\nИсходный текст:\n").slice(1).join("\nИсходный текст:\n");
  // A complete new instruction with a hashtag and task text replaces a previous clarification.
  // A tag-only reply continues the original, as does an answer to the missing date.
  const replyTags=[...body.matchAll(/(?:^|\s)#[\p{L}\p{N}_]+(?=\s|$|[.,;])/gu)];
  const remainder=body.replace(/(?:^|\s)#[\p{L}\p{N}_]+(?=\s|$|[.,;])/gu," ").trim();
  const fresh=replyTags.length>0&&remainder.length>0;
  if(!fresh)body=reply.text.includes("\nИсполнитель: добавить в начало\n")?body+" "+original:original+" "+body;
 }
 const parsed=resolvePrivateTask(body,routes,now);
 if(!parsed.f){
  if(parsed.restart||body.length>1000)return json({method:"sendMessage",chat_id:sender,text:parsed.question+" Задача не создана."});
  return json({method:"sendMessage",chat_id:sender,text:[privatePrefix,parsed.question,"Ответьте на это сообщение. Задача ещё не создана.",parsed.prepend?"Исполнитель: добавить в начало":"Дополнение: добавить в конец","Исходный текст:",body].join("\n"),reply_markup:{force_reply:true,selective:true}});
 }
 const {route,f}=parsed,chat=route.chat,ctx=await auth(pool,id,secret,chat,sender,f.nick);
 if(!ctx||ctx.objectName!==route.objectName||ctx.bot!==route.bot)return json({ok:true});
 if(ready&&!await ready(ctx,chat))return unavailable(json,sender,outcome);
 // Private and group messages have independent message IDs.
 const expiry=Math.floor(now/1000)+600,origin=2**52+m.message_id;
 return json({method:"sendMessage",chat_id:sender,text:preview(ctx,f),reply_markup:{inline_keyboard:[[{text:"Подтвердить и отправить",callback_data:callback(secret,id,chat,sender,ctx,f,expiry,origin,"c")},{text:"Отменить",callback_data:callback(secret,id,chat,sender,ctx,f,expiry,origin,"x")}]]}});
}

export async function handleGroupTask({pool,id,secret,update,json,now=Date.now(),ready,outcome=()=>{}}){
 const q=groupTaskCallback(update?.callback_query)?update.callback_query:null,m=q?q.message:update?.message;
 if(!m||!human(q?q.from:m.from)||!validId(m.message_id)||!Number.isSafeInteger(update.update_id)||update.update_id<0||m.sender_chat)return json({ok:true});
 const sender=String((q?q.from:m.from).id);
 if(!q){
  if(!isGroup(m))return json({ok:true});
  const parts=commandParts(m.text);if(!parts||idNick(parts[1].toLowerCase()))return json({ok:true});
  const chat=String(m.chat.id),ctx=await auth(pool,id,secret,chat,sender,parts[1].toLowerCase());if(!ctx)return json({ok:true});
  const f=parseGroupTask(m.text,now);
  if(!f)return json({method:"sendMessage",chat_id:sender,text:"Не удалось однозначно определить поручение или срок. Укажите одну дату и одного исполнителя. Например: /task @"+parts[1]+" до пятницы подготовить отчёт. Задача не создана."});
  if(m.message_id>=2**52)return json({ok:true});
  if(ready&&!await ready(ctx,chat))return unavailable(json,sender,outcome);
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
 if(!p||!card){outcome("task_expired_or_invalid");return answer("Черновик устарел. Отправьте поручение заново.");}
 const c=await pool.connect();let discard;
 try{
  await c.query("BEGIN");
  const ctx=await auth(c,id,secret,p.chat,sender,card.f.nick);
  const mac=ctx?sign(secret,id,p.chat,sender,ctx,card.f,p.expiry,p.origin,p.op):Buffer.alloc(0);
  if(!ctx||ctx.bot!==String(m.from.id)||ctx.objectName!==card.objectName||mac.length!==p.mac.length||!timingSafeEqual(mac,p.mac)){await c.query("ROLLBACK");outcome("task_context_rejected");return answer("Не удалось подтвердить карточку. Отправьте поручение заново.");}
  const {f}=card,key="decision."+sha(JSON.stringify(["telegram.group.task",ctx.tenant,id,p.chat,sender,p.origin]));
  const fingerprint=sha(JSON.stringify([ctx.actor,ctx.board,ctx.object,ctx.revision,f]));
  const claimed=(await c.query("SELECT dumich_connect.claim_group_task($1::uuid,$2,$3,$4,$5,$6,$7,$8) AS claimed",[id,sha(secret),p.chat,sender,f.nick,ctx.bot,String(p.origin),String(update.update_id)])).rows[0]?.claimed;
  if(claimed!==true){await c.query("ROLLBACK");outcome("task_duplicate");return answer("Поручение уже обработано или отменено.");}
  if(p.op==="x"){await c.query("COMMIT");return answer("Поручение отменено.");}
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[ctx.tenant,ctx.actor]);
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[key]);
  const prev=(await c.query("SELECT task_id AS id,audit_data->>'digest' AS digest FROM dumich_tasks.tasks WHERE tenant_id=$1 AND board_id=$2 AND source_key=$3",[ctx.tenant,ctx.board,key])).rows[0];
  if(prev&&prev.digest!==fingerprint){await c.query("ROLLBACK");return answer("Поручение уже зарегистрировано.");}
  const task=prev?.id??randomUUID();
  if(!prev){
   await c.query("SELECT set_config('app.task_plan',$1,true)",[JSON.stringify({task,board:ctx.board,key,digest:fingerprint,source:"manual",dueDate:f.due,...(f.time?{dueTime:f.time}:{}),criterion:f.criterion,priority:"normal"})]);
   await c.query("SELECT dumich_tasks.create_task($1::uuid,$2::uuid,$3,$4)",[ctx.board,task,f.title,ctx.actor]);
  }
  // SQL checks the exact board, chat, revision and contact. A matching existing row is never reset.
  const delivery=await c.query("SELECT dumich_connect.enqueue_external_delivery($1::uuid,$2::uuid,$3::uuid,$4,$5::bigint,$6) AS state",[ctx.board,task,id,p.chat,ctx.revision,f.nick]);
  const state=delivery.rows[0]?.state;
  if(state!=="pending"&&!(prev&&["sending","sent","cancelled","failed","uncertain"].includes(state)))throw Error("telegram_queue_unconfirmed");
  await c.query("COMMIT");
  outcome(state==="pending"?"task_queued":"task_existing");
  return answer(prev?"Поручение уже зарегистрировано.":"Поручение создано и поставлено в очередь Telegram.");
 }catch(e){try{await c.query("ROLLBACK");}catch(err){discard=err;}if(e.code==="42501"){outcome("task_access_denied");return answer("Доступ изменился. Проверьте настройки.");}outcome("task_transaction_failed");throw e;}finally{c.release(discard);}
}


const regRoles={k:"kitchen",s:"service",b:"bar",d:"director",x:"cancel"};
const regCommand=/^\/register(?:@DumichBot)?(?:\s+([\s\S]+))?$/i;
export const registrationUpdate=u=>typeof u?.message?.text==="string"&&regCommand.test(u.message.text)||typeof u?.callback_query?.data==="string"&&(u.callback_query.data==="d5:join"||/^d5:[ksbdx]:/.test(u.callback_query.data));
const regAuth=(db,id,secret,ch)=>db.query("SELECT dumich_connect.registration_context($1::uuid,$2,$3) AS result",[id,sha(secret),ch]).then(r=>r.rows[0]?.result);
const regMac=(secret,id,ch,ctx,person,name,expiry,op)=>createHmac("sha256",secret).update(JSON.stringify(["registration-v1",id,ch,ctx.tenant,ctx.actor,ctx.board,ctx.object,ctx.bot,ctx.revision,ctx.director,person,name,expiry,op])).digest().subarray(0,16);
function regToken(secret,id,ch,ctx,person,name,expiry,op){
 const b=Buffer.alloc(36);b.writeBigInt64BE(BigInt(ch),0);b.writeBigUInt64BE(BigInt(person),8);b.writeUInt32BE(expiry,16);regMac(secret,id,ch,ctx,person,name,expiry,op).copy(b,20);return "d5:"+op+":"+b.toString("base64url");
}
export async function handleRegistration({pool,id,secret,update,json,now=Date.now()}){
 const q=update.callback_query,m=q?q.message:update.message,actor=q?q.from:m?.from;
 if(!m||!human(actor)||!validId(m.message_id)||!Number.isSafeInteger(update.update_id)||update.update_id<0||m.sender_chat)return json({ok:true});
 const sender=String(actor.id),answer=text=>json({method:"answerCallbackQuery",callback_query_id:q.id,text});
 if(q&&(typeof q.id!=="string"||!/^[-_a-zA-Z0-9]{1,128}$/.test(q.id)))return json({ok:true});
 if(q&&q.data!=="d5:join"){
  if(m.chat?.type!=="private"||String(m.chat.id)!==sender||m.from?.is_bot!==true)return json({ok:true});
  const token=/^d5:([ksbdx]):([A-Za-z0-9_-]{48})$/.exec(q.data),card=/^Dumich COO · Регистрация сотрудника\nОбъект: ([^\r\n]+)\nИмя: ([^\r\n]+)\nВыберите подразделение или отмените\.$/.exec(m.text||"");
  if(!token||!card)return answer("Запрос устарел.");
  const b=Buffer.from(token[2],"base64url"),ch=b.readBigInt64BE(0).toString(),person=b.readBigUInt64BE(8).toString(),expiry=b.readUInt32BE(16),op=token[1],name=card[2];
  if(Number(ch)>=0||!Number.isSafeInteger(Number(ch))||!validId(Number(person))||expiry<Math.floor(now/1000)||expiry>Math.floor(now/1000)+600)return answer("Запрос устарел. Попросите сотрудника повторить регистрацию.");
  const ctx=await regAuth(pool,id,secret,ch);
  if(!ctx||ctx.director!==sender||ctx.bot!==String(m.from.id)||ctx.objectName!==card[1]||!timingSafeEqual(b.subarray(20),regMac(secret,id,ch,ctx,person,name,expiry,op)))return json({ok:true});
  const result=(await pool.query("SELECT dumich_connect.register_external_id($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9) AS result",[id,sha(secret),ch,sender,person,name,regRoles[op],String(expiry),String(update.update_id)])).rows[0]?.result;
  return answer(result==="registered"?"Сотрудник зарегистрирован.":result==="existing"?"Сотрудник уже зарегистрирован.":result==="cancelled"?"Регистрация отменена.":"Запрос уже обработан или недоступен.");
 }
 if(!isGroup(m))return json({ok:true});
 const ch=String(m.chat.id),ctx=await regAuth(pool,id,secret,ch);if(!ctx)return json({ok:true});
 if(q&&(m.from?.is_bot!==true||String(m.from.id)!==ctx.bot))return json({ok:true});
 const cmd=!q?regCommand.exec(m.text||""):null;
 if(!q&&!cmd)return json({ok:true});
 if(sender===ctx.director){
  if(q)return answer("Вы уже подключены как руководитель.");
  return json({method:"sendMessage",chat_id:ch,text:"Сотрудники без @username: нажмите «Зарегистрироваться». Руководитель подтвердит ваше имя и подразделение. Доступ к доскам не предоставляется.",reply_markup:{inline_keyboard:[[{text:"Зарегистрироваться",callback_data:"d5:join"}]]}});
 }
 if(typeof actor.username==="string"&&actor.username.trim())return q?answer("У вас есть @username. Попросите руководителя внести его в справочник."):json({method:"sendMessage",chat_id:ch,text:"Сотрудникам с @username достаточно сообщить его руководителю."});
 const name=(cmd?.[1]||[actor.first_name,actor.last_name].filter(v=>typeof v==="string").join(" ")).replace(/[\r\n\x00-\x1f|]+/g," ").replace(/\s+/g," ").trim().slice(0,120);
 if(!name)return json({ok:true});
 const expiry=Math.floor(now/1000)+600,button=(text,op)=>({text,callback_data:regToken(secret,id,ch,ctx,sender,name,expiry,op)});
 return json({method:"sendMessage",chat_id:ctx.director,text:["Dumich COO · Регистрация сотрудника","Объект: "+ctx.objectName,"Имя: "+name,"Выберите подразделение или отмените."].join("\n"),reply_markup:{inline_keyboard:[[button("Кухня","k"),button("Зал","s")],[button("Бар","b"),button("Руководитель","d")],[button("Отменить","x")]]}});
}
