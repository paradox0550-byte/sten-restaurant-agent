import test from "node:test";
import assert from "node:assert/strict";
import {parseGroupTask,handleGroupTask} from "../src/integrations/telegram/group-tasks.js";
const now=Date.parse("2026-12-16T10:00:00Z"),id="00000000-0000-4000-8000-000000000001",secret="fixture-secret";
const chat={id:-123,type:"supergroup"},from={id:12345,is_bot:false},ctx={tenant:"tenant",actor:"director",board:"00000000-0000-4000-8000-000000000002",object:"00000000-0000-4000-8000-000000000003",bot:"999",revision:"2"};
const text="/task @cook123 | 2026-12-17 | Подготовить меню | Меню согласовано";
const json=body=>body;
test("strict task parser rejects ambiguous and expired commands",()=>{
 assert.deepEqual(parseGroupTask(text,now),{nick:"cook123",due:"2026-12-17",title:"Подготовить меню",criterion:"Меню согласовано"});
 for(const bad of [text.replace("2026-12-17","2026-02-31"),text.replace("2026-12-17","2026-12-15"),text+" | extra",text.replace("/task ","/task@OtherBot "),text.replace("Подготовить меню","Подготовить\nменю"),"Привет"])assert.equal(parseGroupTask(bad,now),null);
});
test("linked owner preview and signed same-sender confirmation create one task with existing outbox",async()=>{
 let previous=null,creates=0,queues=0;const calls=[];
 const query=async(sql,args)=>{calls.push(sql);if(sql.includes("group_task_context"))return {rows:[{result:ctx}]};if(sql.includes("SELECT task_id AS id"))return {rows:previous?[previous]:[]};if(sql.includes("app.task_plan")){const p=JSON.parse(args[0]);previous={id:p.task,digest:p.digest};}if(sql.includes("create_task"))creates++;if(sql.includes("enqueue_external_delivery"))queues++;return {rows:[]};};
 const pool={query,connect:async()=>({query,release(){}})};
 const run=update=>handleGroupTask({pool,id,secret,update,json,now});
 const draft=await run({update_id:1,message:{chat,from,message_id:7,text}});
 assert.equal(draft.method,"sendMessage");assert.equal(creates,0);assert.equal(draft.reply_markup.inline_keyboard[0][0].callback_data,"d3:confirm");
 const card={chat,message_id:8,from:{id:999,is_bot:true},text:draft.text};
 const confirm=(user=from,card0=card)=>run({update_id:2,message:{chat,from:user,message_id:9,text:"/task_confirm",reply_to_message:card0}});
 await confirm({id:555,is_bot:false});assert.equal(creates,0);
 await confirm(from,{...card,text:card.text.replace("Подготовить меню","Другая задача")});assert.equal(creates,0);
 assert.equal((await confirm()).method,"sendMessage");assert.equal(creates,1);assert.equal(queues,1);
 await confirm();assert.equal(creates,1);assert.equal(queues,1);
 assert.equal((await run({update_id:3,callback_query:{id:"callback123",data:"d3:confirm",from,message:card}})).method,"answerCallbackQuery");assert.equal(creates,1);
 const expired=await handleGroupTask({pool,id,secret,update:{update_id:2,message:{chat,from,message_id:9,text:"/task_confirm",reply_to_message:card}},json,now:now+600001});assert.deepEqual(expired,{ok:true});
});
test("unknown sender receives no preview; no personal message saved",async()=>{
 const r=await handleGroupTask({pool:{query:async()=>({rows:[{result:null}]})},id,secret,update:{update_id:1,message:{chat,from,message_id:7,text}},json,now});
 assert.deepEqual(r,{ok:true});
});
