import {taskCard} from "./task-card.js";
// Transport primitives only. Call through the existing credential vault and approved-task outbox.
const fail=code=>Object.assign(new Error(code),{code});
const html=v=>String(v).replace(/[&<>"]/g,x=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[x]);
const isMember=m=>["member","administrator","creator"].includes(m?.status)||(m?.status==="restricted"&&m.is_member===true);
// A regular member inherits the group's default permissions. Restricted bots have individual permissions.
export async function canSendGroupText(member,chatId,call){
 if(["administrator","creator"].includes(member?.status))return true;
 if(member?.status==="restricted")return member.is_member===true&&member.can_send_messages===true;
 if(member?.status!=="member")return false;
 const chat=await call("getChat",{chat_id:chatId});
 return String(chat?.id)===chatId&&chat.permissions?.can_send_messages===true;
}
export function createTelegramGateway({token,chatId,fetchImpl=globalThis.fetch}){
 if(typeof token!=="string"||!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)||!/^-[0-9]{1,20}$/.test(chatId))throw fail("invalid_telegram_config");
 async function call(method,body){
  let form;
  if(body.image){
   form=new FormData();
   for(const [key,value] of Object.entries(body)){
    if(key==="image")form.set(method==="sendPhoto"?"photo":"image",new Blob([value],{type:"image/png"}),"status.png");
    else form.set(key,typeof value==="object"?JSON.stringify(value):String(value));
   }
  }
  let response;try{response=await fetchImpl("https://api.telegram.org/bot"+token+"/"+method,{method:"POST",headers:form?{}:{"content-type":"application/json"},body:form||JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(12000)});}catch{throw fail("telegram_transport_error");}
  let data;
  try{
   if(response.body?.getReader){
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw fail("telegram_invalid_response");}chunks.push(value);}data=JSON.parse(Buffer.concat(chunks).toString("utf8"));}finally{reader.releaseLock();}
   }else data=await response.json();
  }catch{throw fail("telegram_invalid_response");}
  if(!response.ok){
   if([400,401,403,429].includes(response.status)&&data?.ok===false&&data.error_code===response.status)throw Object.assign(fail("telegram_rejected"),{httpStatus:response.status});
   throw fail("telegram_http_error");
  }
  if(data?.ok!==true)throw fail("telegram_invalid_response");return data.result;
 }
 return Object.freeze({
  async verifyTaskRecipient({botId,recipientId}){
   if(!/^[1-9][0-9]{0,19}$/.test(botId)||token.split(":")[0]!==botId||!/^[1-9][0-9]{0,19}$/.test(recipientId))throw fail("task_not_authorized");
   const bot=await call("getChatMember",{chat_id:chatId,user_id:botId});
   if(String(bot?.user?.id)!==botId||bot.user.is_bot!==true||!await canSendGroupText(bot,chatId,call))throw fail("chat_access_unverified");
   const member=await call("getChatMember",{chat_id:chatId,user_id:recipientId});
   if(!isMember(member)||String(member?.user?.id)!==recipientId||member.user.is_bot!==false)throw fail("recipient_unverified");
   const name=[member.user.first_name,member.user.last_name].filter(x=>typeof x==="string").join(" ").trim().slice(0,200);
   return {assigneeName:name||"Ответственный сотрудник"};
  },
  async verifyExternalGroup({botId}){
   if(!/^[1-9][0-9]{0,19}$/.test(botId)||token.split(":")[0]!==botId)throw fail("task_not_authorized");
   const bot=await call("getChatMember",{chat_id:chatId,user_id:botId});
   if(String(bot?.user?.id)!==botId||bot.user.is_bot!==true||!await canSendGroupText(bot,chatId,call))throw fail("chat_access_unverified");
  },
  async publishExternalTask(task){
   if(task?.state!=="approved"||typeof task.approvedBy!=="string"||!task.approvedBy||String(task.chatId)!==chatId||
    typeof task.username!=="string"||!/^[a-z0-9_]{5,32}$/.test(task.username)||typeof task.id!=="string"||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(task.id)||
    !Number.isSafeInteger(task.revision)||task.revision<0||task.revision>999999999)throw fail("task_not_authorized");
   if([task.title,task.objectName,task.deadline,task.criteria].some(v=>typeof v!=="string"||!v.trim()||v.length>600))throw fail("invalid_task");
   const verified=task.recipientId!=null;
   if(verified&&(!/^[1-9][0-9]{0,19}$/.test(task.recipientId)||task.username!=="id_"+task.recipientId||typeof task.assigneeName!=="string"||!task.assigneeName.trim()||task.assigneeName.length>120)||!verified&&/^id_[1-9][0-9]{0,19}$/.test(task.username))throw fail("invalid_task");
   const assignee=verified?'<a href="tg://user?id='+task.recipientId+'">'+html(task.assigneeName)+'</a>':"@"+html(task.username);
   const text=["<b>Dumich COO · Поручение</b>",html(task.title),"Объект: "+html(task.objectName),"Исполнитель: "+assignee,"Срок: "+html(task.deadline),"Критерий: "+html(task.criteria),"Ответы передаются руководителю на проверку."].join("\n");
   const reply_markup={inline_keyboard:[[{text:"Принял",callback_data:"d2:accept:"+task.id+":"+task.revision}],[{text:"Перенос срока",callback_data:"d2:delay:"+task.id+":"+task.revision}],[{text:"Готово",callback_data:"d2:done:"+task.id+":"+task.revision}]]};
   const result=await call("sendMessage",{chat_id:chatId,text,parse_mode:"HTML",reply_markup,link_preview_options:{is_disabled:true}});
   if(!Number.isSafeInteger(result?.message_id)||result.message_id<=0||String(result?.chat?.id)!==chatId)throw fail("telegram_invalid_response");
   return {messageId:result.message_id};
  },
  async publishApprovedTask(task,edit=null){
   if(task?.state!=="approved"||typeof task.approvedBy!=="string"||!task.approvedBy||String(task.chatId)!==chatId||!/^[1-9][0-9]{0,19}$/.test(String(task.assigneeTelegramId)))throw fail("task_not_authorized");
   const fields=[task.id,task.title,task.objectName,task.assigneeName,task.deadline,task.criteria];
   if(fields.some(v=>typeof v!=="string"||!v.trim()||v.length>600))throw fail("invalid_task");
   const card=task.cards?taskCard(task):null;
   const text=[card?"<b>DUMICH AI · "+html(card.label)+"</b>":"<b>DUMICH AI · ЗАДАЧА "+html(task.id)+"</b>",html(task.title),"Объект: "+html(task.objectName),'Ответственный: <a href="tg://user?id='+task.assigneeTelegramId+'">'+html(task.assigneeName)+"</a>","Срок: "+html(task.deadline),"Критерий выполнения: "+html(task.criteria),"Утверждено руководителем"].join("\n");
   const base={chat_id:chatId,...(card?{reply_markup:card.markup}:{})};
   const message={...base,text,parse_mode:"HTML",link_preview_options:{is_disabled:true}};
   let result,kind="text";
   if(edit){
    if(!card||!Number.isSafeInteger(edit.messageId)||edit.messageId<=0||!["photo","text"].includes(edit.kind))throw fail("invalid_card");
    kind=edit.kind;
    if(kind==="text")result=await call("editMessageText",{...message,message_id:edit.messageId});
    else if(edit.captionOnly)result=await call("editMessageCaption",{...base,message_id:edit.messageId,caption:text,parse_mode:"HTML"});
    else result=await call("editMessageMedia",{...base,message_id:edit.messageId,image:card.image,media:{type:"photo",media:"attach://image",caption:text,parse_mode:"HTML"}});
    if(result?.message_id!==edit.messageId)throw fail("telegram_invalid_response");
   }else if(card&&text.length<=1024){
    try{
     result=await call("sendPhoto",{...base,image:card.image,caption:text,parse_mode:"HTML"});kind="photo";
    }catch(e){
     // Only Telegram's explicit rejection of a photo permits a text fallback.
     if(e.code!=="telegram_rejected"||e.httpStatus!==400)throw e;
     result=await call("sendMessage",message);
    }
   }else result=await call("sendMessage",message);
   if(!Number.isSafeInteger(result?.message_id)||result.message_id<=0||String(result?.chat?.id)!==chatId)throw fail("telegram_invalid_response");
   return {messageId:result.message_id,...(card?{kind,late:card.late}:{})};
  },
  normalizeUpdate(update){
   const m=update?.message;
   if(!Number.isSafeInteger(update?.update_id)||String(m?.chat?.id)!==chatId||m?.from?.is_bot!==false||!Number.isSafeInteger(m.from.id)||!Number.isSafeInteger(m.message_id)||typeof m.text!=="string"||!m.text.trim())return null;
   return {updateId:update.update_id,chatId,messageId:m.message_id,senderId:String(m.from.id),text:m.text.slice(0,4096)};
  }
 });
}
