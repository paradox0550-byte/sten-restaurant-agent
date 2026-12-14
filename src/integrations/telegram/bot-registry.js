import {boundedFetch} from "../connect-runtime.js";
const fail=code=>Object.assign(new Error(code),{code,status:403});
// Registry connection is the single credential owner. Persistence must enforce
// tenant/object authorization and unique chat ownership in a transaction.
export function createBotRegistry({runtime,fetchImpl=globalThis.fetch}){
 const guarded=boundedFetch(fetchImpl);
 return Object.freeze({
 async verifyChat({registryConnectionId,chatId,expectedBotId}){
  if(!/^-[0-9]{1,20}$/.test(chatId)||!/^\d{1,20}$/.test(expectedBotId))throw fail("invalid_chat_binding");
  return runtime.withActiveConnection(registryConnectionId,"telegram",async({row,credentials,assertCurrent})=>{
   const token=credentials.token;
   if(typeof token!=="string"||!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token))throw fail("invalid_bot");
   async function call(method,body){
    const r=await guarded("https://api.telegram.org/bot"+token+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
    const d=await r.json();if(d?.ok!==true)throw fail("telegram_verification_failed");return d.result;
   }
   const bot=await call("getMe",{});
   if(bot?.is_bot!==true||String(bot.id)!==expectedBotId)throw fail("bot_identity_mismatch");
   const member=await call("getChatMember",{chat_id:chatId,user_id:bot.id});
   if(!["member","administrator","creator"].includes(member?.status)||(!bot.can_read_all_group_messages&&member.status==="member"))throw fail("chat_access_unverified");
   await assertCurrent();
   return {tenantId:row.tenant_id,registryConnectionId,botId:expectedBotId,chatId,revision:Number(row.revision),verified:true};
  });
 }
 });
}
