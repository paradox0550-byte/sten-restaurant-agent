// Transport primitives only. Call through the existing credential vault and approved-task outbox.
const fail=code=>Object.assign(new Error(code),{code});
const html=v=>String(v).replace(/[&<>"]/g,x=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[x]);
const isMember=m=>["member","administrator","creator"].includes(m?.status)||(m?.status==="restricted"&&m.is_member===true);
export function createTelegramGateway({token,chatId,fetchImpl=globalThis.fetch}){
 if(typeof token!=="string"||!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)||!/^-[0-9]{1,20}$/.test(chatId))throw fail("invalid_telegram_config");
 async function call(method,body){
  let response;try{response=await fetchImpl("https://api.telegram.org/bot"+token+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(12000)});}catch{throw fail("telegram_transport_error");}
  let data;
  try{
   if(response.body?.getReader){
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw fail("telegram_invalid_response");}chunks.push(value);}data=JSON.parse(Buffer.concat(chunks).toString("utf8"));}finally{reader.releaseLock();}
   }else data=await response.json();
  }catch{throw fail("telegram_invalid_response");}
  if(!response.ok){
   if([400,401,403,429].includes(response.status)&&data?.ok===false&&data.error_code===response.status)throw fail("telegram_rejected");
   throw fail("telegram_http_error");
  }
  if(data?.ok!==true)throw fail("telegram_invalid_response");return data.result;
 }
 return Object.freeze({
  async verifyTaskRecipient({botId,recipientId}){
   if(!/^[1-9][0-9]{0,19}$/.test(botId)||token.split(":")[0]!==botId||!/^[1-9][0-9]{0,19}$/.test(recipientId))throw fail("task_not_authorized");
   const bot=await call("getChatMember",{chat_id:chatId,user_id:botId});
   if(!isMember(bot)||String(bot?.user?.id)!==botId||bot.user.is_bot!==true)throw fail("chat_access_unverified");
   const member=await call("getChatMember",{chat_id:chatId,user_id:recipientId});
   if(!isMember(member)||String(member?.user?.id)!==recipientId||member.user.is_bot!==false)throw fail("recipient_unverified");
   const name=[member.user.first_name,member.user.last_name].filter(x=>typeof x==="string").join(" ").trim().slice(0,200);
   return {assigneeName:name||"Ответственный сотрудник"};
  },
  async publishApprovedTask(task){
   if(task?.state!=="approved"||typeof task.approvedBy!=="string"||!task.approvedBy||String(task.chatId)!==chatId||!/^[1-9][0-9]{0,19}$/.test(String(task.assigneeTelegramId)))throw fail("task_not_authorized");
   const fields=[task.id,task.title,task.objectName,task.assigneeName,task.deadline,task.criteria];
   if(fields.some(v=>typeof v!=="string"||!v.trim()||v.length>600))throw fail("invalid_task");
   const text=["<b>DUMICH AI · ЗАДАЧА "+html(task.id)+"</b>",html(task.title),"Объект: "+html(task.objectName),'Ответственный: <a href="tg://user?id='+task.assigneeTelegramId+'">'+html(task.assigneeName)+"</a>","Срок: "+html(task.deadline),"Критерий выполнения: "+html(task.criteria),"Утверждено руководителем"].join("\n");
   const result=await call("sendMessage",{chat_id:chatId,text,parse_mode:"HTML",link_preview_options:{is_disabled:true}});
   if(!Number.isSafeInteger(result?.message_id)||result.message_id<=0||String(result?.chat?.id)!==chatId)throw fail("telegram_invalid_response");
   return {messageId:result.message_id};
  },
  normalizeUpdate(update){
   const m=update?.message;
   if(!Number.isSafeInteger(update?.update_id)||String(m?.chat?.id)!==chatId||m?.from?.is_bot!==false||!Number.isSafeInteger(m.from.id)||!Number.isSafeInteger(m.message_id)||typeof m.text!=="string"||!m.text.trim())return null;
   return {updateId:update.update_id,chatId,messageId:m.message_id,senderId:String(m.from.id),text:m.text.slice(0,4096)};
  }
 });
}
