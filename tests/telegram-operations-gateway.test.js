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
  if(url.endsWith("/getChat"))return Response.json({ok:true,result:{id:-100123,permissions:{can_send_messages:true}}});
  sent=body;return new Response(JSON.stringify({ok:true,result:{message_id:7,chat:{id:-100123}}}));
 }});
 const member=await gateway.verifyTaskRecipient({botId:"12345",recipientId:"987"});
 await gateway.publishApprovedTask({state:"approved",approvedBy:"manager",chatId:"-100123",assigneeTelegramId:"987",id:"Task",title:"<script>",objectName:"Restaurant",assigneeName:member.assigneeName,deadline:"Tomorrow",criteria:"Report"});
 assert.equal(sent.parse_mode,"HTML");assert.ok(sent.text.includes("&lt;script&gt;"));assert.ok(sent.text.includes('tg://user?id=987'));assert.ok(sent.text.includes("A &lt; B"));
});
const cardTask={state:"approved",approvedBy:"operator",chatId:"-100123",assigneeTelegramId:"123",id:"10000000-0000-4000-8000-000000000001",boardId:"10000000-0000-4000-8000-000000000002",title:"<Check>",objectName:"Fixture",assigneeName:"Manager",deadline:"2030-01-01",criteria:"Report",status:"new",revision:0,cards:true};
const cardGateway=fetchImpl=>createTelegramGateway({token:"12345:"+"x".repeat(25),chatId:"-100123",fetchImpl});
const msg=()=>new Response(JSON.stringify({ok:true,result:{message_id:7,chat:{id:-100123}}}));
test("PNG card, escaped caption, revisioned buttons and edits preserve original message",async()=>{
 const methods=[];
 const g=cardGateway(async(url,{body})=>{
  const method=url.split("/").at(-1);methods.push(method);
  if(method==="sendPhoto"){
   assert.deepEqual([...new Uint8Array(await body.get("photo").arrayBuffer()).slice(0,8)],[137,80,78,71,13,10,26,10]);
   assert.match(body.get("caption"),/Новая/);assert.match(body.get("caption"),/&lt;Check&gt;/);
   const kb=JSON.parse(body.get("reply_markup")).inline_keyboard;
   assert.equal(kb[0][0].callback_data,"d1:start:"+cardTask.id+":0");
   assert.ok(kb[1][0].url.endsWith("#task-"+cardTask.id+"."+cardTask.boardId));
  }else if(method==="editMessageMedia"){
   assert.equal(body.get("message_id"),"7");assert.match(JSON.parse(body.get("media")).caption,/В работе/);
  }else assert.equal(JSON.parse(body).message_id,7);
  return msg();
 });
 const result=await g.publishApprovedTask(cardTask);assert.equal(result.kind,"photo");
 await g.publishApprovedTask({...cardTask,status:"in_progress",revision:1},result);
 await g.publishApprovedTask({...cardTask,status:"review",revision:2},{...result,captionOnly:true});
 await g.publishApprovedTask({...cardTask,status:"done",revision:3},{...result,kind:"text"});
 assert.deepEqual(methods,["sendPhoto","editMessageMedia","editMessageCaption","editMessageText"]);
});
test("text fallback only after definitive photo rejection, never after timeout or rate limit",async()=>{
 for(const error of [400,429,"network"]){
  const calls=[];
  const g=cardGateway(async url=>{
   calls.push(url.split("/").at(-1));
   if(calls.length>1)return msg();
   if(error==="network")throw Error();
   return new Response(JSON.stringify({ok:false,error_code:error}),{status:error});
  });
  if(error===400){assert.equal((await g.publishApprovedTask(cardTask)).kind,"text");assert.deepEqual(calls,["sendPhoto","sendMessage"]);}
  else{await assert.rejects(g.publishApprovedTask(cardTask));assert.equal(calls.length,1);}
 }
});


import {connectedTelegramWebhook} from "../src/integrations/connect-telegram.js";
test("external task contains exactly three buttons, no board access and no numeric employee ID",async()=>{
 let body;
 const g=cardGateway(async(url,options)=>{assert.ok(url.endsWith("/sendMessage"));body=JSON.parse(options.body);return msg();});
 const task={state:"approved",approvedBy:"operator",chatId:"-100123",id:cardTask.id,username:"external_staff",title:"<Check>",objectName:"Fixture",deadline:"2030-01-01",criteria:"Report",revision:0};
 assert.equal((await g.publishExternalTask(task)).messageId,7);
 assert.deepEqual(body.reply_markup.inline_keyboard.flat().map(b=>b.text),["Принял","Перенос срока","Готово"]);
 assert.deepEqual(body.reply_markup.inline_keyboard.flat().map(b=>b.callback_data),["accept","delay","done"].map(a=>"d2:"+a+":"+task.id+":0"));
 assert.ok(body.reply_markup.inline_keyboard.flat().every(b=>!b.url&&Buffer.byteLength(b.callback_data)<=64));
 assert.ok(body.text.includes("@external_staff"));assert.ok(body.text.includes("&lt;Check&gt;"));
 await assert.rejects(g.publishExternalTask({...task,state:"draft"}),/task_not_authorized/);
});
test("external callbacks record actual sender for review, never impersonate a board actor",async()=>{
 const flags={...dispatchEnv,DUMICH_TELEGRAM_EXTERNAL_TASKS_ENABLED:"true"};
 const id="10000000-0000-4000-8000-000000000003";
 const json=(data,status=200)=>new Response(JSON.stringify(data),{status});
 const calls=[];
 const run=async(op,env=flags,result="recorded")=>{
  const update={update_id:9,callback_query:{id:"test_callback",data:"d2:"+op+":"+cardTask.id+":0",from:{id:123,is_bot:false,username:"another_user",first_name:"Other"},message:{message_id:7,chat:{id:-100123,type:"supergroup"},from:{id:12345,is_bot:true}}}};
  return connectedTelegramWebhook({id,env,json,readJson:r=>r.json(),log:()=>{},request:new Request("https://example.test",{method:"POST",headers:{"x-telegram-bot-api-secret-token":"x".repeat(43)},body:JSON.stringify(update)}),pool:{query:async(sql,args)=>{calls.push({sql,args});return {rows:[{result}]};}}});
 };
 for(const op of ["accept","delay","done"]){const response=await run(op);assert.equal((await response.json()).method,"answerCallbackQuery");assert.equal(calls.at(-1).args[10],op);assert.equal(calls.at(-1).args[6],"another_user");}
 assert.ok(calls.every(c=>c.sql.includes("capture_external_action")&&!c.sql.includes("move_task")));
 const before=calls.length;
 await run("done",{...flags,DUMICH_TELEGRAM_EXTERNAL_TASKS_ENABLED:"false"});await run("done",{...flags,DUMICH_DEPLOYMENT_ENV:"production"});await run("invalid");
 assert.equal(calls.length,before);
 assert.match((await (await run("done",flags,"duplicate")).json()).text,/зафиксирован/);
});

test("external delivery respects group defaults and restricted bot write permissions",async()=>{
 for(const [member,allowed] of [[{status:"restricted",is_member:true,can_send_messages:false},false],[{status:"member"},false],[{status:"restricted",is_member:true,can_send_messages:true},true]]){
  const gateway=createTelegramGateway({token:"12345:"+"x".repeat(25),chatId:"-123",fetchImpl:async url=>{
   if(url.endsWith("/getChatMember"))return Response.json({ok:true,result:{...member,user:{id:12345,is_bot:true}}});
   assert.ok(url.endsWith("/getChat"));return Response.json({ok:true,result:{id:-123,permissions:{can_send_messages:false}}});
  }});
  const result=gateway.verifyExternalGroup({botId:"12345"});
  if(allowed)await result;else await assert.rejects(result,/chat_access_unverified/);
 }
});
