import test from "node:test";
import assert from "node:assert/strict";
import {parseGroupTask,handleGroupTask,handlePrivateTask,resolvePrivateTask,handleRegistration} from "../src/integrations/telegram/group-tasks.js";
const now=Date.parse("2026-12-16T10:00:00Z"),id="00000000-0000-4000-8000-000000000001",secret="fixture-secret";
const chat={id:-123,type:"supergroup"},from={id:12345,is_bot:false},ctx={tenant:"tenant",actor:"director",board:"00000000-0000-4000-8000-000000000002",object:"00000000-0000-4000-8000-000000000003",objectName:"TED",bot:"999",revision:"2"};
const text="/task @cook123 | 2026-12-17 | Подготовить меню к 12:00 | Меню согласовано";
const json=body=>body;
test("structured and natural commands preserve exact Moscow deadline",()=>{
 assert.deepEqual(parseGroupTask(text,now),{nick:"cook123",due:"2026-12-17",time:"12:00",title:"Подготовить меню к 12:00",criterion:"Меню согласовано"});
 assert.deepEqual(parseGroupTask("/tasks@DumichBot @Cook123 меню завтра в 12:00 подготовь",now),{nick:"cook123",due:"2026-12-17",time:"12:00",title:"меню подготовь",criterion:"Предоставить результат руководителю"});
 for(const bad of [text.replace("2026-12-17","2026-02-31"),text.replace("2026-12-17","2026-12-15"),text+" | extra",text.replace("/task ","/task@OtherBot "),text.replace("Подготовить меню","Подготовить\nменю"),"Привет","/task @cook123 сегодня в 08:00 меню","/task @cook123 завтра в 99:00 меню","/task @cook123 меню"])assert.equal(parseGroupTask(bad,now),null);
});
function fixture(state="pending"){
 let claimed=new Set(),creates=0,queues=0,plan;
 const query=async(sql,args)=>{if(sql.includes("group_task_context"))return {rows:[{result:ctx}]};if(sql.includes("claim_group_task")){const key=args[6];if(claimed.has(key))return {rows:[{claimed:false}]};claimed.add(key);return {rows:[{claimed:true}]};}if(sql.includes("SELECT task_id AS id"))return {rows:[]};if(sql.includes("app.task_plan"))plan=JSON.parse(args[0]);if(sql.includes("create_task"))creates++;if(sql.includes("enqueue_external_delivery")){queues++;return {rows:[{state}]};}return {rows:[]};};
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

const routes=[{chat:"-123",nick:"davidchagalidze",name:"Давид",objectName:"Ресторан Тед",bot:"999"},{chat:"-456",nick:"zzimask",name:"Андрей — бригадир",objectName:"Гранд Фуд",bot:"999"}];
test("private routing retains business unit, registered name and exact time",()=>{
 const r=resolvePrivateTask("#Дельта\nДавит, переделать меню завтра до 13:00",routes,now);
 assert.equal(r.route.chat,"-123");assert.equal(r.f.nick,"davidchagalidze");assert.equal(r.f.due,"2026-12-17");assert.equal(r.f.time,"13:00");assert.equal(r.f.title,"#Дельта переделать меню");
 assert.equal(resolvePrivateTask("#Азия @zZimask завтра в 12:00 запускаем Фо Бо",routes,now).route.chat,"-456");
 for(const bad of ["#Азия Давит, переделать меню завтра до 13:00","Давит, переделать меню завтра до 13:00","#Дельта Давит, переделать меню до 13:00","#Дельта #Азия Давит завтра меню"])assert.ok(!resolvePrivateTask(bad,routes,now).f);
 assert.ok(!resolvePrivateTask("#Дельта Давит завтра меню",[...routes,{...routes[0],chat:"-789"}],now).f);
});
test("private draft uses authorized routes and separate origin; clarification only, no writes",async()=>{
 const privateCtx={...ctx,objectName:"Ресторан Тед"};let writes=0;
 const pool={query:async(sql)=>{if(sql.includes("private_task_routes"))return {rows:[{result:routes}]};if(sql.includes("group_task_context"))return {rows:[{result:privateCtx}]};writes++;return {rows:[]};}};
 const m={chat:{id:12345,type:"private"},from,message_id:7,text:"#Дельта Давит, переделать меню завтра до 13:00"};
 const run=(message,p=pool)=>handlePrivateTask({pool:p,id,secret,update:{update_id:1,message},json,now});
 const draft=await run(m);assert.equal(draft.method,"sendMessage");assert.equal(draft.chat_id,"12345");assert.ok(draft.text.includes("#Дельта переделать меню"));
 const token=draft.reply_markup.inline_keyboard[0][0].callback_data;assert.equal(Buffer.from(token.slice(5),"base64url").readBigUInt64BE(8),2n**52n+7n);
 assert.equal(writes,0);
 assert.deepEqual(await run(m,{query:async()=>({rows:[{result:[]}]})}),{ok:true});
 const prompt=await run({...m,text:"Давит, переделать меню завтра до 13:00"});assert.equal(prompt.reply_markup.force_reply,true);
 const filled=await run({...m,message_id:8,text:"#Дельта",reply_to_message:{text:prompt.text,date:Math.floor(now/1000),from:{id:999,is_bot:true}}});assert.ok(filled.reply_markup.inline_keyboard);assert.equal(writes,0);
});

test("date clarification retains previously stated exact time",()=>{
 const p=resolvePrivateTask("#Дельта Давит, переделать меню до 13:00 завтра",routes,now);
 assert.equal(p.f.time,"13:00");assert.equal(p.f.title,"#Дельта переделать меню");
 assert.ok(!resolvePrivateTask("#Дельта Давит, переделать меню завтра до 13:00 к 14:00",routes,now).f);
});

test("repeated recipient and missing directory entry produce actionable response",()=>{
 const p=resolvePrivateTask("@zZimask\n#ГрандФуд @zzimask , завтра проверить меню бара до 11:00",routes,now);
 assert.equal(p.f.nick,"zzimask");assert.equal(p.f.time,"11:00");
 const missing=resolvePrivateTask("@potomuchtova\n#ГрандФуд @potomuchtova , Утром проверьте меню бара до 11:00",routes,now);
 assert.equal(missing.restart,true);assert.ok(missing.question.includes("не зарегистрирован"));
 assert.ok(!resolvePrivateTask("#ГрандФуд @zzimask @davidchagalidze завтра проверить меню",routes,now).f);
 const undated=resolvePrivateTask("#ГрандФуд @zzimask утром проверить меню до 11:00",routes,now);assert.ok(!undated.f);assert.ok(undated.question.includes("Уточните срок"));
});

test("registration is private, owner-approved, signed and bound to actual Telegram ID",async()=>{
 const rc={...ctx,director:"12345",objectName:"Гранд Фуд"};let writes=0;
 const pool={query:async(sql,args)=>{if(sql.includes("registration_context"))return {rows:[{result:rc}]};if(sql.includes("register_external_id")){writes++;assert.equal(args[4],"56789");assert.equal(args[5],"Аро");assert.equal(args[6],"kitchen");return {rows:[{result:"registered"}]};}throw Error("unexpected query");}};
 const run=update=>handleRegistration({pool,id,secret,update,json,now});
 const button=await run({update_id:1,message:{chat,from,message_id:20,text:"/register"}});
 assert.equal(button.chat_id,"-123");assert.equal(button.reply_markup.inline_keyboard[0][0].callback_data,"d5:join");
 const draft=await run({update_id:2,callback_query:{id:"join",data:"d5:join",from:{id:56789,is_bot:false,first_name:"Аро"},message:{chat,from:{id:999,is_bot:true},message_id:21}}});
 assert.equal(draft.chat_id,"12345");assert.equal(writes,0);assert.ok(draft.text.includes("Аро"));
 const token=draft.reply_markup.inline_keyboard[0][0].callback_data;
 const m={chat:{id:12345,type:"private"},message_id:22,from:{id:999,is_bot:true},text:draft.text};
 await run({update_id:3,callback_query:{id:"click",data:token,from:{id:555,is_bot:false},message:m}});
 await run({update_id:4,callback_query:{id:"click",data:token,from,message:{...m,text:draft.text.replace("Аро","Другой")}}});
 assert.equal(writes,0);
 const out=await run({update_id:5,callback_query:{id:"click",data:token,from,message:m}});assert.equal(out.method,"answerCallbackQuery");assert.equal(writes,1);
});
test("verified contact without username is selected by name",()=>{
 const r=resolvePrivateTask("#Азия Аро завтра до 12:00 подготовить кухню",[{chat:"-456",nick:"id_56789",name:"Аро",objectName:"Гранд Фуд",bot:"999"}],now);
 assert.equal(r.f.nick,"id_56789");assert.equal(r.f.recipientLabel,"Аро");
});

test("two namesakes require the full registered display name",()=>{
 const staff=[{chat:"-456",nick:"potomuchtova",name:"Анастасия — менеджер",objectName:"Гранд Фуд",bot:"999"},{chat:"-456",nick:"id_56789",name:"Анастасия — су-шеф ФАРШ",objectName:"Гранд Фуд",bot:"999"}];
 const ambiguous=resolvePrivateTask("#Фарш Анастасия завтра до 12:00 инвентаризация",staff,now);
 assert.ok(ambiguous.restart);assert.ok(ambiguous.question.includes("несколько исполнителей"));
 const r=resolvePrivateTask("#Фарш Анастасия су-шеф ФАРШ, завтра до 12:00 инвентаризация",staff,now);
 assert.equal(r.f.nick,"id_56789");assert.equal(r.f.recipientLabel,"Анастасия — су-шеф ФАРШ");
});

import {setupDirectorBot} from "../src/integrations/connect-telegram.js";

test("director help and setup are restricted to authorized private chat",async()=>{
 const verifiedRoutes=[{chat:"-123",nick:"cook123",name:"Cook",objectName:"TED",bot:"99999"}];
 const privateCtx={...ctx,bot:"99999",objectName:"TED"};
 const calls=[],scopeMenus=new Map(),runtimeFactory=({actor})=>({withActiveConnection:async(i,p,work)=>{assert.equal(actor.role,"owner");return work({row:{tenant_id:"tenant",revision:2},credentials:{token:"99999:fixturetokenfixturetoken123"},assertCurrent:async()=>{}});}});
 const pool={query:async(sql)=>({rows:[{result:sql.includes("private_task_routes")?verifiedRoutes:privateCtx}]})};
 const env={DUMICH_CONNECT_WEBHOOK_BASE_URL:"https://example.com"};
 const fetchImpl=async(url,init)=>{const method=new URL(url).pathname.split("/").pop(),body=JSON.parse(init.body);calls.push(method);let result;
  if(method==="getMe")result={id:99999,is_bot:true,can_read_all_group_messages:true};
  else if(method==="getWebhookInfo")result={url:"https://example.com/webhooks/telegram/"+id,allowed_updates:["message","callback_query"]};
  else if(method==="getChatMember")result={status:"administrator"};
  else if(method==="setMyCommands"){scopeMenus.set(body.scope.chat_id,body.commands);result=true;}
  else if(method==="getMyCommands")result=scopeMenus.get(body.scope.chat_id);
  else throw Error("unexpected "+method);
  return new Response(JSON.stringify({ok:true,result}),{status:200,headers:{"content-type":"application/json"}});
 };
 const run=(command,p=pool)=>setupDirectorBot({pool:p,id,secret,env,json,runtimeFactory,fetchImpl,update:{message:{chat:{id:12345,type:"private"},from,text:command}}});
 const help=await run("/help");assert.equal(help.chat_id,"12345");assert.ok(help.text.includes("#ТЕД"));assert.equal(calls.length,0);
 assert.deepEqual(await run("/setup",{query:async()=>({rows:[{result:[]}]})}),{ok:true});assert.equal(calls.length,0);
 const result=await run("/setup");assert.ok(result.text.includes("Личное меню: настроено"));assert.ok(result.text.includes("TED: меню настроено"));assert.ok(!calls.includes("setWebhook"));assert.equal(scopeMenus.size,2);
});

test("do not acknowledge a new task unless enqueue confirms pending",async()=>{
 const {run}=fixture(null),draft=await run({update_id:1,message:{chat,from,message_id:7,text}});
 const card={chat:{id:12345,type:"private"},message_id:8,from:{id:999,is_bot:true},text:draft.text};
 await assert.rejects(run({update_id:2,callback_query:{id:"click",data:draft.reply_markup.inline_keyboard[0][0].callback_data,from,message:card}}),/telegram_queue_unconfirmed/);
});
