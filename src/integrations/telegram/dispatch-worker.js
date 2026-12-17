import {randomUUID} from "node:crypto";
import {createConnectRuntime} from "../connect-runtime.js";
import {createTelegramGateway} from "./operations-gateway.js";
export const dispatchEnabled=env=>env.DUMICH_DEPLOYMENT_ENV==="dev"&&env.DUMICH_CONNECT_ENABLED==="true"&&env.DUMICH_CONNECT_TELEGRAM_ENABLED==="true"&&env.DUMICH_TELEGRAM_ENABLED==="true"&&env.DUMICH_TELEGRAM_MULTI_CHAT_ENABLED==="true"&&env.DUMICH_TELEGRAM_DISPATCH_ENABLED==="true";
// No implicit retries: a lost HTTP response or process crash may follow a successful Telegram send.
export async function runTelegramDispatch({enginePool,pool,runId,env=process.env,limit=1,fetchImpl=globalThis.fetch,runtimeFactory=createConnectRuntime,gatewayFactory=createTelegramGateway}){
 if(!dispatchEnabled(env)||!enginePool||!pool||enginePool===pool||typeof runId!=="string"||!Number.isSafeInteger(limit)||limit<1||limit>5)throw Error("dispatch_disabled_or_invalid");
 const query=async(sql,args)=>(await enginePool.query(sql,args)).rows[0]?.result;
 const counts={sent:0,failed:0,uncertain:0,cancelled:0};
 const cards=env.DUMICH_TELEGRAM_CARDS_ENABLED==="true";
 const externalEnabled=env.DUMICH_TELEGRAM_EXTERNAL_TASKS_ENABLED==="true";
 const card=(op,p={},claim=null,ack=null)=>query("SELECT dumich_connect.card_work($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result",[runId,op,p.tenantId,p.boardId,p.taskId,claim,ack?.kind,p.revision,ack?.late]);
 const delivery=(p,recipient)=>({state:"approved",approvedBy:p.actorId,chatId:p.chatId,assigneeTelegramId:p.recipientId,id:p.taskId,boardId:p.boardId,title:p.title,objectName:p.objectName,assigneeName:recipient.assigneeName,deadline:p.deadline,criteria:p.criteria||"Отметьте выполнение в DUMICH AI и передайте результат руководителю.",priority:p.priority,status:p.status,revision:p.revision,cards});
 async function withRecipient(p,work){
  const runtime=runtimeFactory({pool,actor:{tenantId:p.tenantId,id:p.actorId,role:"admin"},env});
  return runtime.withActiveConnection(p.connectionId,"telegram",async({row,credentials,assertCurrent})=>{
   if(row.tenant_id!==p.tenantId||row.object_id!==p.registryObjectId||String(row.revision)!==p.connectionRevision||typeof credentials.token!=="string"||credentials.token.split(":")[0]!==p.botId)throw Object.assign(Error(),{code:"revision_changed"});
   const gateway=gatewayFactory({token:credentials.token,chatId:p.chatId,fetchImpl});
   let recipient;
   if(p.externalUsername){
    if(!externalEnabled||p.externalUsername!==p.recipientId)throw Object.assign(Error(),{code:"task_not_authorized"});
    await gateway.verifyExternalGroup({botId:p.botId});
    if(p.externalUserId)await gateway.verifyTaskRecipient({botId:p.botId,recipientId:p.externalUserId});
    recipient={assigneeName:p.externalName||p.externalUsername};
   }else recipient=await gateway.verifyTaskRecipient({botId:p.botId,recipientId:p.recipientId});
   await assertCurrent();
   return work(gateway,recipient);
  });
 }
 if(cards){
  const edit=await card("edit");
  if(edit){
   try{
    await withRecipient(edit,async(gateway,recipient)=>{
     if(JSON.stringify(edit)!==JSON.stringify(await card("edit")))throw Error("stale_card");
     const ack=await gateway.publishApprovedTask(delivery(edit,recipient),{kind:edit.kind,messageId:Number(edit.messageId)});
     if(!await card("confirm",edit,null,ack))throw Error("stale_card");
    });
   }catch{await card("defer",edit);counts.failed++;}
  }
 }
 for(let i=0;i<limit;i++){
  const claimId=randomUUID();
  const claim=await query("SELECT dumich_connect.dispatch_claim($1::uuid,$2::uuid) AS result",[runId,claimId]);
  if(!claim)break;
  if(claim.claimId!==claimId||!claim.tenantId||!claim.boardId||!claim.taskId)throw Error("invalid_dispatch_claim");
  const args=[runId,claim.tenantId,claim.boardId,claim.taskId,claimId];
  const payload=()=>query("SELECT dumich_connect.dispatch_payload($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid) AS result",args);
  let status="cancelled",messageId=null,sendStarted=false,details=null,ack=null;
  try{
   const first=await payload();
   if(first&&first.tenantId===claim.tenantId&&first.boardId===claim.boardId&&first.taskId===claim.taskId&&first.actorId&&first.recipientId){
    await withRecipient(first,async(gateway,recipient)=>{
     details=cards&&!first.externalUsername?await card("details",first,claimId):first;
     if(!details||details.recipientId!==first.recipientId||JSON.stringify(await payload())!==JSON.stringify(first))return;
     sendStarted=true;
     const result=details.externalUsername?await gateway.publishExternalTask({state:"approved",approvedBy:details.actorId,chatId:details.chatId,id:details.taskId,username:details.externalUsername,recipientId:details.externalUserId||null,assigneeName:details.externalName,title:details.title,objectName:details.objectName,deadline:Number.isFinite(Date.parse(details.deadline))?new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",dateStyle:"short",timeStyle:"short"}).format(new Date(details.deadline))+" МСК":details.deadline,criteria:details.criteria||"Представьте результат руководителю.",revision:Number(details.taskRevision)}):await gateway.publishApprovedTask(delivery(details,recipient));
     ack=result;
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
  if(cards&&!details?.externalUsername&&status==="sent"&&finished===true&&!(await card("confirm",details,claimId,ack)))counts.uncertain++;
  counts[finished===true?status:"uncertain"]++;
 }
 return counts;
}
