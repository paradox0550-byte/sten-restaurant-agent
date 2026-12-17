import {dispatchNotifications,createTelegramSender} from "./notifications.js";
export function createSchedulerStore({pool,resolveAuthorizedRecipient}){
 if(typeof resolveAuthorizedRecipient!=="function")throw Error("Recipient authorization required");
 return {
 async claim(){const r=await pool.query("SELECT * FROM dumich_telegram.claim_notification()");const x=r.rows[0];return x?{id:x.id,tenantId:x.tenant_id,recipient:x.recipient_id,text:x.body}:null;},
 resolveAuthorizedRecipient,
 async finish(item,result){await pool.query("SELECT dumich_telegram.finish_notification($1,$2::uuid,$3,$4)",[item.tenantId,item.id,result.status,result.retryAfter??60]);}
 };
}
export async function runTelegramDispatch({pool,token,resolveAuthorizedRecipient,fetchImpl,limit=25}){
 await pool.query("SELECT dumich_telegram.expire_claims()");
 return dispatchNotifications({store:createSchedulerStore({pool,resolveAuthorizedRecipient}),send:createTelegramSender({token,fetchImpl}),limit});
}
