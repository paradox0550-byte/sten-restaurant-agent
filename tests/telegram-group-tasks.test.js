import test from "node:test";
import assert from "node:assert/strict";
import {parseGroupTask,handleGroupTask} from "../src/integrations/telegram/group-tasks.js";
const now=Date.parse("2026-12-16T10:00:00Z"),id="00000000-0000-4000-8000-000000000001",secret="fixture-secret";
const chat={id:-123,type:"supergroup"},from={id:12345,is_bot:false},ctx={tenant:"tenant",actor:"director",board:"00000000-0000-4000-8000-000000000002",object:"00000000-0000-4000-8000-000000000003",objectName:"TED",bot:"999",revision:"2"};
const text="/task @cook123 | 2026-12-17 | Подготовить меню к 12:00 | Меню согласовано";
const json=body=>body;
test("structured and natural commands preserve exact Moscow deadline",()=>{
 assert.deepEqual(parseGroupTask(text,now),{nick:"cook123",due:"2026-12-17",time:"12:00",title:"Подготовить меню к 12:00",criterion:"Меню согласовано"});
 assert.deepEqual(parseGroupTask("/tasks@DumichBot @Cook123 меню завтра в 12:00 подготовь",now),{nick:"cook123",due:"2026-12-17",time:"12:00",title:"меню подготовь",criterion:"Предоставить результат руководителю"});
 for(const bad of [text.replace("2026-12-17","2026-02-31"),text.replace("2026-12-17","2026-12-15"),text+" | extra",text.replace("/task ","/task@OtherBot "),text.replace("Подготовить меню","Подготовить\nменю"),"Привет","/task @cook123 сегодня в 08:00 меню","/task @cook123 завтра в 99:00 меню","/task @cook123 меню"])assert.equal(parseGroupTask(bad,now),null);
});
function fixture(){
 let claimed=new Set(),creates=0,queues=0,plan;
 const query=async(sql,args)=>{if(sql.includes("group_task_context"))return {rows:[{result:ctx}]};if(sql.includes("claim_group_task")){const key=args[6];if(claimed.has(key))return {rows:[{claimed:false}]};claimed.add(key);return {rows:[{claimed:true}]};}if(sql.includes("SELECT task_id AS id"))return {rows:[]};if(sql.includes("app.task_plan"))plan=JSON.parse(args[0]);if(sql.includes("create_task"))creates++;if(sql.includes("enqueue_external_delivery"))queues++;return {rows:[]};};
 const pool={query,connect:async()=>({query,release(){}})};
 const run=(update,at=now)=>handleGroupTask({pool,id,secret,update,json,now:at});
 return {run,stats:()=>({creates,queues,plan})};
}
test("private preview without visible code, only signed same-owner confirmation",async()=>{
 const {run,stats}=fixture();
 const draft=await run({update_id:1,message:{chat,from,message_id:7,text}});
 assert.equal(draft.method,"sendMessage");assert.equal(draft.chat_id,"12345");assert.equal(stats().creates,0);assert.ok(!draft.text.includes("Код:"));assert.ok(!draft.reply_parameters);
 const [confirm,cancel]=draft.reply_markup.inline_keyboard[0];assert.ok(confirm.callback_data.length<=64);assert.ok(cancel.callback_data.length<=64);
 const card={chat:{id:12345,type:"private"},message_id:8,from:{id:999,is_bot:true},text:draft.text};
 const click=(button=confirm,card0=card,user=from,at=now)=>run({update_id:2,callback_query:{id:"callback123",data:button.callback_data,from:user,message:card0}},at);
 await click(confirm,{...card,chat});await click(confirm,card,{id:555,is_bot:false});
 await click(confirm,{...card,text:card.text.replace("Подготовить меню","Другая задача")});
 await click(confirm,card,from,now+601000);assert.equal(stats().creates,0);
 assert.equal((await click()).method,"answerCallbackQuery");assert.equal(stats().creates,1);assert.equal(stats().queues,1);assert.equal(stats().plan.dueTime,"12:00");
 await click();await click(cancel);assert.equal(stats().creates,1);assert.equal(stats().queues,1);
});
test("cancel is durable; old public confirmation rejected",async()=>{
 const {run,stats}=fixture(),draft=await run({update_id:1,message:{chat,from,message_id:7,text}});
 const [confirm,cancel]=draft.reply_markup.inline_keyboard[0],card={chat:{id:12345,type:"private"},message_id:8,from:{id:999,is_bot:true},text:draft.text};
 for(const [i,data] of [cancel.callback_data,confirm.callback_data,"d3:confirm"].entries())await run({update_id:i+2,callback_query:{id:"callback"+i,data,from,message:card}});
 assert.equal(stats().creates,0);assert.equal(stats().queues,0);
});
test("unknown sender receives no preview",async()=>{
 const r=await handleGroupTask({pool:{query:async()=>({rows:[{result:null}]})},id,secret,update:{update_id:1,message:{chat,from,message_id:7,text}},json,now});
 assert.deepEqual(r,{ok:true});
});

test("multiline real-world task with historical weekday and inclusive Friday deadline",()=>{
 const f=parseGroupTask("/tasks @arrow15199 на тебе фото бизнес ланчей\nЗа два дня только понедельник сделали\nДо пятницы включительно все фотографируем",now);
 assert.equal(f.due,"2026-12-18");assert.equal(f.time,null);assert.equal(f.nick,"arrow15199");
 assert.ok(f.title.includes("За два дня только понедельник сделали"));
 assert.ok(f.title.includes("все фотографируем"));
 assert.equal(parseGroupTask("/task @cook123 до пятницы к 12:00 подготовить меню",now).time,"12:00");
 assert.equal(parseGroupTask("/task @cook123 послезавтра подготовить меню",now).due,"2026-12-18");
 assert.equal(parseGroupTask("/task @cook123 до пятницы или завтра подготовить меню",now),null);
});
test("ambiguous command yields private guidance only for linked owner",async()=>{
 const {run,stats}=fixture();
 const response=await run({update_id:1,message:{chat,from,message_id:7,text:"/task @cook123 подготовь меню"}});
 assert.equal(response.method,"sendMessage");assert.equal(response.chat_id,"12345");assert.equal(stats().creates,0);assert.ok(response.text.includes("Задача не создана"));
});
