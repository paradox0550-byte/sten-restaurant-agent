import test from "node:test";
import assert from "node:assert/strict";
import {createTelegramGateway} from "../src/integrations/telegram/operations-gateway.js";
test("Telegram transport rejects unapproved tasks and foreign chats",async()=>{
 let calls=0;
 const g=createTelegramGateway({token:"12345:"+"x".repeat(25),chatId:"-100123",fetchImpl:async()=>{calls++;return {ok:true,json:async()=>({ok:true,result:{message_id:7,chat:{id:-100123}}})};}});
 const task={state:"approved",approvedBy:"manager",chatId:"-100123",assigneeTelegramId:"123",id:"TED-1",title:"Check",objectName:"TED",assigneeName:"Manager",deadline:"Tomorrow",criteria:"Report"};
 await assert.rejects(g.publishApprovedTask({...task,state:"draft"}),/task_not_authorized/);
 await assert.rejects(g.publishApprovedTask({...task,chatId:"-999"}),/task_not_authorized/);
 assert.equal(calls,0);
 assert.equal(g.normalizeUpdate({update_id:1,message:{chat:{id:-999},from:{id:123,is_bot:false},message_id:1,text:"hello"}}),null);
 assert.deepEqual(await g.publishApprovedTask(task),{messageId:7});
 assert.equal(calls,1);
});

import {runTelegramDispatch} from "../src/integrations/telegram/dispatch-worker.js";
const dispatchEnv={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_CONNECT_ENABLED:"true",DUMICH_CONNECT_TELEGRAM_ENABLED:"true",DUMICH_TELEGRAM_ENABLED:"true",DUMICH_TELEGRAM_MULTI_CHAT_ENABLED:"true",DUMICH_TELEGRAM_DISPATCH_ENABLED:"true"};
function dispatchFixture({revoked=false,sendError=null,postSendError=false,ack=true}={}){
 const data={tenantId:"tenant",actorId:"manager",connectionId:"connection",connectionRevision:"2",registryObjectId:"anchor",objectId:"restaurant",boardId:"board",taskId:"task",chatId:"-100123",botId:"12345",recipientId:"987",recipientRevision:"1",taskRevision:"0",title:"Check",objectName:"Restaurant",deadline:"2026-12-15T12:00:00Z"};
 let reads=0,sends=0,claimed=false;const finishes=[];
 const enginePool={async query(sql,args){
  if(sql.includes("dispatch_claim")){if(claimed)return {rows:[{result:null}]};claimed=true;return {rows:[{result:{tenantId:data.tenantId,boardId:data.boardId,taskId:data.taskId,claimId:args[1]}}]};}
  if(sql.includes("dispatch_payload")){reads++;return {rows:[{result:revoked&&reads>1?null:data}]};}
  if(sql.includes("dispatch_finish")){finishes.push(args);return {rows:[{result:ack}]};}
  throw Error("unexpected query");
 }};
 const runtimeFactory=()=>({async withActiveConnection(id,provider,work){
  assert.equal(id,data.connectionId);assert.equal(provider,"telegram");
  const result=await work({row:{tenant_id:"tenant",object_id:"anchor",revision:2},credentials:{token:"12345:"+"x".repeat(25)},assertCurrent:async()=>{}});
  if(postSendError)throw Error("revision_changed");return result;
 }});
 const gatewayFactory=()=>({verifyTaskRecipient:async()=>({assigneeName:"Verified employee"}),async publishApprovedTask(task){sends++;assert.equal(task.assigneeTelegramId,"987");if(sendError)throw Object.assign(Error(sendError),{code:sendError});return {messageId:77};}});
 return {options:{enginePool,pool:{},runId:"run",env:dispatchEnv,runtimeFactory,gatewayFactory,limit:2},finishes,sends:()=>sends};
}
test("dispatch records message ID and does not send the same queue item twice",async()=>{
 const f=dispatchFixture();assert.deepEqual(await runTelegramDispatch(f.options),{sent:1,failed:0,uncertain:0,cancelled:0});
 assert.equal(f.sends(),1);assert.deepEqual(f.finishes[0].slice(-2),["sent","77"]);
});
test("dispatch rechecks revoked permission before sending",async()=>{
 const f=dispatchFixture({revoked:true});assert.equal((await runTelegramDispatch(f.options)).cancelled,1);assert.equal(f.sends(),0);assert.deepEqual(f.finishes[0].slice(-2),["cancelled",null]);
});
test("dispatch distinguishes definitive rejection and ambiguous delivery without retry",async()=>{
 for(const [code,status] of [["telegram_rejected","failed"],["telegram_transport_error","uncertain"]]){
  const f=dispatchFixture({sendError:code});assert.equal((await runTelegramDispatch(f.options))[status],1);assert.equal(f.sends(),1);assert.deepEqual(f.finishes[0].slice(-2),[status,null]);
 }
});
test("confirmed Message ID survives post-send revision failure; missing acknowledgement is uncertain",async()=>{
 const f=dispatchFixture({postSendError:true});assert.equal((await runTelegramDispatch(f.options)).sent,1);assert.deepEqual(f.finishes[0].slice(-2),["sent","77"]);
 const g=dispatchFixture({ack:false});assert.equal((await runTelegramDispatch(g.options)).uncertain,1);assert.equal(g.sends(),1);
});
test("dispatch is disabled outside Dev",async()=>{
 const f=dispatchFixture();await assert.rejects(runTelegramDispatch({...f.options,env:{...dispatchEnv,DUMICH_DEPLOYMENT_ENV:"production"}}),/dispatch_disabled/);assert.equal(f.sends(),0);
});
test("gateway verifies employee membership and escapes task text",async()=>{
 let sent;const gateway=createTelegramGateway({token:"12345:"+"x".repeat(25),chatId:"-100123",fetchImpl:async(url,options)=>{
  const body=JSON.parse(options.body);if(url.endsWith("/getChatMember"))return new Response(JSON.stringify({ok:true,result:{status:"member",user:{id:Number(body.user_id),is_bot:body.user_id==="12345",first_name:"A < B"}}}));
  sent=body;return new Response(JSON.stringify({ok:true,result:{message_id:7,chat:{id:-100123}}}));
 }});
 const member=await gateway.verifyTaskRecipient({botId:"12345",recipientId:"987"});
 await gateway.publishApprovedTask({state:"approved",approvedBy:"manager",chatId:"-100123",assigneeTelegramId:"987",id:"Task",title:"<script>",objectName:"Restaurant",assigneeName:member.assigneeName,deadline:"Tomorrow",criteria:"Report"});
 assert.equal(sent.parse_mode,"HTML");assert.ok(sent.text.includes("&lt;script&gt;"));assert.ok(sent.text.includes('tg://user?id=987'));assert.ok(sent.text.includes("A &lt; B"));
});
