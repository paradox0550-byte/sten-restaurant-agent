// Transport primitives only. Call through the existing credential vault and approved-task outbox.
const fail=code=>Object.assign(new Error(code),{code});
export function createTelegramGateway({token,chatId,fetchImpl=globalThis.fetch}){
 if(!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)||!/^-[0-9]{1,20}$/.test(chatId))throw fail("invalid_telegram_config");
 async function call(method,body){
  let response;try{response=await fetchImpl("https://api.telegram.org/bot"+token+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(12000)});}catch{throw fail("telegram_transport_error");}
  if(!response.ok)throw fail("telegram_http_error");
  let data;try{data=await response.json();}catch{throw fail("telegram_invalid_response");}
  if(data?.ok!==true)throw fail("telegram_invalid_response");return data.result;
 }
 return Object.freeze({
  async publishApprovedTask(task){
   if(task?.state!=="approved"||typeof task.approvedBy!=="string"||!task.approvedBy||String(task.chatId)!==chatId||!/^\d{1,20}$/.test(String(task.assigneeTelegramId)))throw fail("task_not_authorized");
   const fields=[task.id,task.title,task.objectName,task.assigneeName,task.deadline,task.criteria];
   if(fields.some(v=>typeof v!=="string"||!v.trim()||v.length>600))throw fail("invalid_task");
   const text=["DUMICH AI · ЗАДАЧА "+task.id,task.title,"Объект: "+task.objectName,"Ответственный: "+task.assigneeName,"Срок: "+task.deadline,"Критерий выполнения: "+task.criteria,"Утверждено руководителем"].join("\n");
   const result=await call("sendMessage",{chat_id:chatId,text,link_preview_options:{is_disabled:true}});
   if(!Number.isSafeInteger(result?.message_id)||String(result?.chat?.id)!==chatId)throw fail("telegram_invalid_response");
   return {messageId:result.message_id};
  },
  normalizeUpdate(update){
   const m=update?.message;
   if(!Number.isSafeInteger(update?.update_id)||String(m?.chat?.id)!==chatId||m?.from?.is_bot!==false||!Number.isSafeInteger(m.from.id)||!Number.isSafeInteger(m.message_id)||typeof m.text!=="string"||!m.text.trim())return null;
   return {updateId:update.update_id,chatId,messageId:m.message_id,senderId:String(m.from.id),text:m.text.slice(0,4096)};
  }
 });
}
