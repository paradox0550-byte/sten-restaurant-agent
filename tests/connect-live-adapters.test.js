import {createConnectedAdapters} from "../src/integrations/connect-runtime.js";
import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,randomBytes} from "node:crypto";
import {createHash} from "node:crypto";
import {activateTelegramWebhook,connectedTelegramWebhook,webhookUrl,ensureTelegramTaskDelivery} from "../src/integrations/connect-telegram.js";
import {createRemarkedPurchasesAdapter} from "../src/integrations/loyalty/remarked-purchases.js";
const id=randomUUID(),token="12345:"+randomBytes(24).toString("base64url");
const env={DUMICH_CONNECT_ENABLED:"true",DUMICH_TELEGRAM_ENABLED:"true",DUMICH_CONNECT_TELEGRAM_ENABLED:"true",DUMICH_CONNECT_WEBHOOK_BASE_URL:"https://fixture.example"};
const response=value=>new Response(JSON.stringify(value));
const runtime={withActiveConnection:async(k,p,fn)=>fn({row:{revision:3,external_id:"-123"},credentials:{token},assertCurrent:async()=>{}})};
test("Telegram activation refuses other webhook and never sends secret to UI",async()=>{
 const calls=[],binding=[];
 const fetchImpl=async(url,options)=>{
 const method=String(url).split("/").at(-1);calls.push({method,options});
 return response({ok:true,result:{getMe:{id:12345,is_bot:true,can_read_all_group_messages:true},getChatMember:{status:"member"},getWebhookInfo:{url:""},setWebhook:true}[method]});
 };
 const r=await activateTelegramWebhook({id,revision:3,env,runtime,fetchImpl,bind:async(...a)=>binding.push(a)});
 const body=JSON.parse(calls.at(-1).options.body);
 assert.equal(body.url,webhookUrl(env.DUMICH_CONNECT_WEBHOOK_BASE_URL,id));assert.equal(body.allowed_updates[0],"message");
 assert.equal(binding[0][3],createHash("sha256").update(body.secret_token).digest("hex"));
 assert.equal(binding[1][4],"active");assert.ok(!JSON.stringify(r).includes(body.secret_token));
 const other=async(url)=>response({ok:true,result:String(url).endsWith("getMe")?{id:12345,is_bot:true,can_read_all_group_messages:true}:String(url).endsWith("getChatMember")?{status:"member"}:{url:"https://other.example"}});
 await assert.rejects(activateTelegramWebhook({id,revision:3,env,runtime,fetchImpl:other,bind:async()=>{throw Error("must not bind");}}),/webhook_already_in_use/);
});
test("webhook hashes secret and passes only classified group metadata to database",async()=>{
 const secret=randomBytes(32).toString("base64url");let call;
 const pool={query:async(sql,params)=>{call={sql,params};return {rows:[{accepted:true}]};}};
 const body={update_id:1,message:{chat:{id:-123,type:"supergroup"},message_id:4,from:{is_bot:false},text:"Не работает холодильник"}};
 const r=await connectedTelegramWebhook({id,env,pool,json:(body,status=200)=>({body,status}),request:{method:"POST",headers:new Headers({"x-telegram-bot-api-secret-token":secret})},readJson:async()=>body});
 assert.equal(r.status,200);assert.equal(call.params[0],id);assert.notEqual(call.params[1],secret);assert.ok(!JSON.stringify(call).includes("холодильник"));assert.equal(call.params[5],"engineering");
});
test("ReMarked aggregates exact point only, omits personal identifiers, rejects wrong point",async()=>{
 const record={id:"receipt-1",point:"100",date:"2026-12-11 13:00:00",order_type:"sales",order_sum:"100.00",discount_sum:"10.00",increase_sum:"1.00",guest:{id:"guest-id",fio:"Private Guest",phone:"private-phone"}};
 const create=rows=>createRemarkedPurchasesAdapter({token:"fixture",point:"100",fetchImpl:async(url,options)=>{
 const b=JSON.parse(options.body);assert.equal(b.params.point,100);assert.equal(b.params.with_items,false);assert.equal(b.method,"PurchasesApi.GetPurchasesData");
 return response({jsonrpc:"2.0",id:b.id,result:{status:"ok",data:rows}});
 }});
 const report=await create([record,{...record,id:"receipt-2"}]).report({start:"2026-12-11",end:"2026-12-11"});
 assert.equal(report.salesAmount,182);assert.equal(report.identifiedGuestSalesAmount,182);assert.equal(report.anonymousSalesAmount,0);assert.equal(report.financialAuthority,false);assert.equal(report.coverage,"unverified");assert.equal(report.bonusRedemption,"unknown");assert.equal(report.marketing.observedRevenuePerGuest,182);assert.equal(report.marketing.averageReceiptsPerGuest,2);assert.equal(report.marketing.segments.repeatRecent,0);assert.equal(report.marketing.lifetimeValue,null);assert.equal(report.marketing.campaignROI,null);
 const dates={start:"2026-12-11",end:"2026-12-11"};
 assert.equal((await create([record,record]).report(dates)).salesReceipts,1);
 await assert.rejects(create([record,{...record,order_sum:"800"}]).report(dates),/INVALID_RESPONSE/);
 const mixed=await create([record,{...record,id:"anonymous",guest:null}]).report({start:"2026-12-11",end:"2026-12-11"});assert.equal(mixed.identifiedGuestSalesAmount,91);assert.equal(mixed.anonymousSalesAmount,91);assert.equal(mixed.marketing.intelligence.averageCheck,91);assert.equal(mixed.marketing.intelligence.identificationRate,50);assert.equal(mixed.marketing.intelligence.identifiedRevenueShare,50);assert.equal(mixed.marketing.intelligence.daily[0].receipts,2);assert.equal(mixed.marketing.intelligence.recencyFrequency.segments.recentSingle,1);assert.equal(mixed.marketing.intelligence.sampleWarning,true);assert.equal(mixed.marketing.intelligence.observedRfm.monetaryMedian,91);assert.equal(mixed.marketing.intelligence.observedRfm.segments.other,1);assert.equal(report.repeatGuests,0);assert.equal(report.identifiedVisitDays,1);assert.equal(report.mapping,"point_matched");
 assert.ok(!JSON.stringify(report).includes("guest-id"));assert.ok(!JSON.stringify(report).includes("Private Guest"));
 await assert.rejects(create([{...record,point:"200"}]).report({start:"2026-12-11",end:"2026-12-11"}),/PERMISSION_UNVERIFIED/);
});

test("ReMarked historical windows preserve guest identity and normalize point",async()=>{
 const calls=[];const a=createRemarkedPurchasesAdapter({token:"fixture",point:"001",fetchImpl:async(url,options)=>{const b=JSON.parse(options.body);calls.push(b.params);assert.equal(b.params.point,1);return response({jsonrpc:"2.0",id:b.id,result:{status:"ok",data:[{id:String(b.id),point:1,date:b.params.from,order_type:"sales",order_sum:"100",discount_sum:"0",increase_sum:"0",guest:{id:"same"}}]}});}});
 const r=await a.report({start:"2026-01-01",end:"2026-03-01"});assert.equal(calls.length,2);assert.equal(calls[0].to,calls[1].from);assert.equal(r.identifiedGuests,1);assert.equal(r.repeatGuests,1);assert.equal(r.salesAmount,200);
});

test("ReMarked point denial probes token without point and never verifies unscoped data",async()=>{
 const calls=[];const adapters=createConnectedAdapters({fetchImpl:async(url,options)=>{
 const b=JSON.parse(options.body);calls.push(b.params);
 if(Object.hasOwn(b.params,"point"))return new Response("",{status:401});
 return response({jsonrpc:"2.0",id:b.id,result:{status:"ok",data:[{point:99,guest:{phone:"private"}}]}});
 }});
 const result=await adapters.check({provider:"remarked",external_id:"1"},{purchasesToken:"fixture"});
 assert.equal(calls.length,2);assert.equal(calls[1].limit,100);assert.deepEqual(result.health.observedPointIds,["99"]);assert.equal(result.verified,false);assert.equal(result.health.authorization,"accepted");assert.equal(result.health.mapping,"point_access_denied");assert.ok(!JSON.stringify(result).includes("private"));
});
test("ReMarked invalid token remains denied",async()=>{
 const adapters=createConnectedAdapters({fetchImpl:async()=>new Response("",{status:401})});
 await assert.rejects(adapters.check({provider:"remarked",external_id:"1"},{purchasesToken:"fixture"}),e=>e.upstreamStatus===401);
});

test("Dev webhook diagnostics distinguish group filters from rejected bindings without logging content",async()=>{
 const secret=randomBytes(32).toString("base64url"),log=[];
 const request={method:"POST",headers:new Headers({"x-telegram-bot-api-secret-token":secret})};
 const message={chat:{id:-123,type:"supergroup"},message_id:4,from:{is_bot:false},text:"Тест DUMICH — не работает тестовый принтер"};
 const run=(msg,accepted,mode="dev")=>connectedTelegramWebhook({
  id,request,env:{...env,DUMICH_DEPLOYMENT_ENV:mode},log:item=>log.push(item),
  json:(body,status=200)=>({body,status}),readJson:async()=>({update_id:1,message:msg}),
  pool:{query:async()=>{if(accepted===null)throw Error(secret);return {rows:[{accepted}]};}}
 });
 assert.equal((await run(message,true)).status,200);
 assert.equal((await run(message,false)).status,200);
 assert.equal((await run({...message,text:"Привет"},true)).status,200);
 assert.equal((await run(message,null)).status,503);
 await run(message,true,"production");
 await run({...message,chat:{type:"private"}},true);
 assert.deepEqual(log,["telegram webhook accepted_or_duplicate","telegram webhook binding_rejected","telegram webhook group_activity","telegram webhook ingest_failed"]);
});

test("iiko scopes discovery, verifies organization, handles unavailable aggregates and HTTP errors",async()=>{
 const {createIikoAdapter}=await import("../src/integrations/iiko/cloud-adapter.js");
 const organizationId=randomUUID(),credentials={appId:"fixture",apiKey:"fixture",clientSecret:"fixture",organizationId,currency:"RUB",taxBasis:"net"};
 const period={start:"2025-03-01",end:"2025-03-31"};
 const calls=[];
 const adapter=createIikoAdapter({credentials,fetchImpl:async(url,options)=>{
  calls.push(url);const body=JSON.parse(options.body);
  if(url.endsWith("access_token"))return response({token:"temporary"});
  assert.equal(options.headers.authorization,"Bearer temporary");
  if(url.endsWith("organizations"))return response({organizations:[{id:organizationId,name:"Fixture",externalData:"private"}]});
  if(url.includes("columns"))return response(["OpenDate.Typed","Organization.Id","DeletedWithWriteoff","OrderDeleted","DishDiscountSumInt","DishAmountInt"].map(name=>({name,canGroup:true,canFilter:true,canAggregate:true})));
  assert.equal(body.filters[1].values[0],organizationId);
  assert.deepEqual(body.filters.slice(2).map(x=>x.values[0]),["NOT_DELETED","NOT_DELETED"]);
  return response({data:[{"OpenDate.Typed":"2025-03-03",DishDiscountSumInt:42,DishAmountInt:4}]});
 }});
 assert.deepEqual(await adapter.organizations(),[{id:organizationId,name:"Fixture"}]);
 const r=await adapter.sales(period);
 assert.equal(r.dishCount,4);assert.equal(r.revenue,42);assert.equal(r.cost,null);assert.equal(r.checks,null);
 assert.equal(r.operatingProfit,null);
 await assert.rejects(adapter.sales({...period,end:"2025-04-01"}));
 for(const status of [401,403,429,503]){
  const failed=createIikoAdapter({credentials,fetchImpl:async()=>new Response("private",{status})});
  await assert.rejects(failed.sales(period),e=>e.upstreamStatus===status&&!e.message.includes("private"));
 }
 const denied=createIikoAdapter({credentials,fetchImpl:async url=>url.endsWith("access_token")?response({token:"temporary"}):response({organizations:[]})});
 await assert.rejects(denied.sales(period),e=>e.code==="PERMISSION_UNVERIFIED");
});
test("Telegram inspection checks rights and webhook types without replacing a foreign URL",async()=>{
 const calls=[];
 const fetchImpl=async url=>{
  const method=String(url).split("/").at(-1);calls.push(method);
  return response({ok:true,result:{getMe:{id:12345,is_bot:true},getChatMember:{status:"member"},getWebhookInfo:{url:"https://other.invalid/private",allowed_updates:["message"],pending_update_count:7,last_error_message:"do-not-return"}}[method]});
 };
 const r=await activateTelegramWebhook({inspect:true,id,revision:3,env,runtime,fetchImpl,bind:()=>assert.fail()});
 assert.deepEqual(calls,["getMe","getChatMember","getWebhookInfo"]);
 assert.deepEqual(r,{probe:true,verified:false,telegram:{readable:false,route:"other",messages:true,callbacks:false,pending:7,previousError:false}});
});
test("approved callbacks use verified context only, in one transaction, no fallback on replay",async()=>{
 const environment={...env,DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_TELEGRAM_CARDS_ENABLED:"true",DUMICH_TELEGRAM_DISPATCH_ENABLED:"true",DUMICH_TELEGRAM_MULTI_CHAT_ENABLED:"true"};
 const update={update_id:111,callback_query:{id:"synthetic",data:"d1:start:"+id+":0",from:{id:99,is_bot:false},message:{chat:{type:"group",id:-11},from:{is_bot:true,id:12345},message_id:92}}};
 const secret=randomBytes(32).toString("base64url");
 const request=new Request("https://fixture.invalid/",{method:"POST",headers:{"x-telegram-bot-api-secret-token":secret}});
 const run=async(outcome,enabled=true)=>{
  const calls=[];
  const pool={connect:async()=>({release(){},async query(sql,args){
   calls.push(sql);
   if(sql.includes("card_transition")){
    assert.ok(!JSON.stringify(args).includes(secret));assert.equal(args[2],"-11");assert.equal(args[5],"99");
    return {rows:[{result:outcome?{outcome,actor:"server-actor",tenant:"server-tenant",board:id}:null}]};
   }
   if(sql.includes("set_config"))assert.deepEqual(args,["server-tenant","server-actor"]);
   if(sql.includes("move_task"))assert.deepEqual(args,[id,id,"in_progress",0]);
  }})};
  const result=await connectedTelegramWebhook({id,request,pool,env:enabled?environment:env,json:b=>b,readJson:async()=>update,log:()=>{}});
  return {result,calls};
 };
 const allowed=await run("authorized");assert.equal(allowed.result.method,"answerCallbackQuery");
 assert.equal(allowed.calls.at(-1),"COMMIT");assert.equal(allowed.calls.filter(x=>x.includes("move_task")).length,1);
 for(const status of ["duplicate","stale",null])assert.ok(!(await run(status)).calls.some(x=>x.includes("move_task")));
 assert.equal((await run("authorized",false)).calls.length,0);
 update.callback_query.from.is_bot=true;assert.equal((await run("authorized")).calls.length,0);
});

test("ordinary group activity carries no text or sender and is distinct from issues",async()=>{
 const secret=randomBytes(32).toString("base64url"),calls=[];
 const pool={query:async(sql,params)=>{calls.push({sql,params});return {rows:[{accepted:true}]};}};
 const run=message=>connectedTelegramWebhook({id,env,pool,json:(body,status=200)=>({body,status}),request:{method:"POST",headers:new Headers({"x-telegram-bot-api-secret-token":secret})},readJson:async()=>({update_id:2,message})});
 const message={chat:{id:-123,type:"supergroup"},message_id:5,from:{id:123456,is_bot:false},text:"Обычный секретный текст"};
 assert.equal((await run(message)).status,200);assert.deepEqual(calls[0].params.slice(2),["-123","5","2",null,null]);
 assert.ok(!JSON.stringify(calls).includes(message.text));assert.ok(!JSON.stringify(calls).includes("123456"));
 await run({...message,from:{is_bot:true}});await run({...message,chat:{id:123,type:"private"}});assert.equal(calls.length,1);
});

const taskEnv={...env,DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_CONNECT_NOTIFY_ENABLED:"true",DUMICH_TELEGRAM_EXTERNAL_TASKS_ENABLED:"true",DUMICH_TELEGRAM_MULTI_CHAT_ENABLED:"true",DUMICH_TELEGRAM_DISPATCH_ENABLED:"true"};
test("Telegram task probe rejects a matched, readable message-only webhook",async()=>{
 const fetchImpl=async url=>response({ok:true,result:{getMe:{id:12345,is_bot:true},getChatMember:{status:"administrator"},getWebhookInfo:{url:webhookUrl(env.DUMICH_CONNECT_WEBHOOK_BASE_URL,id),allowed_updates:["message"]}}[url.split("/").at(-1)]});
 const result=await activateTelegramWebhook({id,revision:3,env:taskEnv,runtime,fetchImpl,inspect:true});
 assert.equal(result.verified,false);assert.equal(result.telegram.callbacks,false);assert.equal(result.telegram.route,"matched");
});
test("authorized preview restores missing callbacks on the same webhook and verifies the result",async()=>{
 const url=webhookUrl(env.DUMICH_CONNECT_WEBHOOK_BASE_URL,id),secret=randomBytes(32).toString("base64url");
 const ctx={tenant:"test",actor:"owner",bot:"12345",revision:"3",objectName:"Ресторан Тед"};
 for(const mode of ["repair","already","foreign","denied","unchanged","unauthorized","custom"]){
  const calls=[],events=[];
  let types=mode==="already"?["message","callback_query"]:["message","edited_message"];
  const runtimeFactory=()=>({withActiveConnection:async(k,p,fn)=>fn({row:{tenant_id:"test",revision:3},credentials:{token},assertCurrent:async()=>{}})});
  const fetchImpl=async(uri,init)=>{
   const method=uri.split("/").at(-1),body=JSON.parse(init.body);calls.push({method,body});
   if(method==="setWebhook"&&mode==="repair")types=body.allowed_updates;
   return response({ok:true,result:{getMe:{id:12345,is_bot:true},getChatMember:{status:mode==="denied"?"left":"administrator",user:{id:12345,is_bot:true}},
    getWebhookInfo:{url:mode==="foreign"?"https://foreign.invalid":url,allowed_updates:types,max_connections:35,has_custom_certificate:mode==="custom"},setWebhook:true}[method]});
  };
  const draft=await connectedTelegramWebhook({id,env:taskEnv,json:x=>x,log:e=>events.push(e),
   pool:{query:async sql=>({rows:[{result:mode==="unauthorized"?null:sql.includes("private_task_routes")?[{...ctx,chat:"-789",nick:"cook123",name:"Cook"}]:ctx}]})},
   request:{method:"POST",headers:new Headers({"x-telegram-bot-api-secret-token":secret})},
   readJson:async()=>({update_id:1,message:{message_id:7,chat:{id:111,type:"private"},from:{id:111,is_bot:false},text:"#ТЕД @cook123 проверить меню завтра"}}),
   ensureTaskDelivery:opts=>ensureTelegramTaskDelivery({...opts,runtimeFactory,fetchImpl})});
  assert.equal(!!draft.reply_markup,["repair","already"].includes(mode),mode);
  if(mode==="unauthorized")assert.equal(calls.length,0);
  const changes=calls.filter(c=>c.method==="setWebhook");
  assert.equal(changes.length,["repair","unchanged"].includes(mode)?1:0);
  if(changes.length){
   assert.deepEqual(changes[0].body,{url,secret_token:secret,allowed_updates:["message","edited_message","callback_query"],drop_pending_updates:false,max_connections:35});
   assert.equal(calls.at(-1).method,"getWebhookInfo");
   assert.equal(calls.find(c=>c.method==="getChatMember").body.chat_id,"-789");
  }
  assert.equal(events.includes("telegram webhook task_callbacks_restored"),mode==="repair");
  assert.ok(!JSON.stringify([draft,events]).includes(secret));
 }
});
