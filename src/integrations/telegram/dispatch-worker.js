import {randomUUID} from "node:crypto";
import {createConnectRuntime} from "../connect-runtime.js";
import {createTelegramGateway} from "./operations-gateway.js";
export const dispatchEnabled=env=>env.DUMICH_DEPLOYMENT_ENV==="dev"&&env.DUMICH_CONNECT_ENABLED==="true"&&env.DUMICH_CONNECT_TELEGRAM_ENABLED==="true"&&env.DUMICH_TELEGRAM_ENABLED==="true"&&env.DUMICH_TELEGRAM_MULTI_CHAT_ENABLED==="true"&&env.DUMICH_TELEGRAM_DISPATCH_ENABLED==="true";
// No implicit retries: a lost HTTP response or process crash may follow a successful Telegram send.
export async function runTelegramDispatch({enginePool,pool,runId,env=process.env,limit=1,fetchImpl=globalThis.fetch,runtimeFactory=createConnectRuntime,gatewayFactory=createTelegramGateway}){
 if(!dispatchEnabled(env)||!enginePool||!pool||enginePool===pool||typeof runId!=="string"||!Number.isSafeInteger(limit)||limit<1||limit>5)throw Error("dispatch_disabled_or_invalid");
 const query=async(sql,args)=>(await enginePool.query(sql,args)).rows[0]?.result;
 const counts={sent:0,failed:0,uncertain:0,cancelled:0};
 for(let i=0;i<limit;i++){
  const claimId=randomUUID();
  const claim=await query("SELECT dumich_connect.dispatch_claim($1::uuid,$2::uuid) AS result",[runId,claimId]);
  if(!claim)break;
  if(claim.claimId!==claimId||!claim.tenantId||!claim.boardId||!claim.taskId)throw Error("invalid_dispatch_claim");
  const args=[runId,claim.tenantId,claim.boardId,claim.taskId,claimId];
  const payload=()=>query("SELECT dumich_connect.dispatch_payload($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid) AS result",args);
  let status="cancelled",messageId=null,sendStarted=false;
  try{
   const first=await payload();
   if(first&&first.tenantId===claim.tenantId&&first.boardId===claim.boardId&&first.taskId===claim.taskId&&first.actorId&&first.recipientId){
    const runtime=runtimeFactory({pool,actor:{tenantId:first.tenantId,id:first.actorId,role:"admin"},env});
    await runtime.withActiveConnection(first.connectionId,"telegram",async({row,credentials,assertCurrent})=>{
     if(row.tenant_id!==first.tenantId||row.object_id!==first.registryObjectId||String(row.revision)!==first.connectionRevision||typeof credentials.token!=="string"||credentials.token.split(":")[0]!==first.botId)return;
     const gateway=gatewayFactory({token:credentials.token,chatId:first.chatId,fetchImpl});
     const recipient=await gateway.verifyTaskRecipient({botId:first.botId,recipientId:first.recipientId});
     await assertCurrent();
     const current=await payload();
     if(!current||JSON.stringify(current)!==JSON.stringify(first))return;
     sendStarted=true;
     const result=await gateway.publishApprovedTask({state:"approved",approvedBy:first.actorId,chatId:first.chatId,assigneeTelegramId:first.recipientId,id:first.taskId,title:first.title,objectName:first.objectName,assigneeName:recipient.assigneeName,deadline:first.deadline,criteria:"Отметьте выполнение в DUMICH AI и передайте результат руководителю."});
     if(!Number.isSafeInteger(result?.messageId)||result.messageId<=0)throw Error("invalid_message_id");
     messageId=String(result.messageId);status="sent";
    });
   }
  }catch(e){
   // A post-send revision failure must not discard a confirmed Message ID.
   if(messageId!==null)status="sent";
   else if(sendStarted)status=e?.code==="telegram_rejected"?"failed":"uncertain";
   else status=["recipient_unverified","chat_access_unverified","task_not_authorized","revision_changed"].includes(e?.code)?"cancelled":"failed";
  }
  const finished=await query("SELECT dumich_connect.dispatch_finish($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6,$7) AS result",[...args,status,messageId]);
  counts[finished===true?status:"uncertain"]++;
 }
 return counts;
}
