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
