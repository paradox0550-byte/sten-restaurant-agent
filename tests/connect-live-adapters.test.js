import {createConnectedAdapters} from "../src/integrations/connect-runtime.js";
import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,randomBytes} from "node:crypto";
import {createHash} from "node:crypto";
import {activateTelegramWebhook,connectedTelegramWebhook,webhookUrl} from "../src/integrations/connect-telegram.js";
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
 assert.equal(report.salesAmount,182);assert.equal(report.identifiedGuestSalesAmount,182);assert.equal(report.anonymousSalesAmount,0);assert.equal(report.financialAuthority,false);assert.equal(report.coverage,"unverified");assert.equal(report.bonusRedemption,"unknown");assert.equal(report.marketing.observedRevenuePerGuest,182);assert.equal(report.marketing.averageReceiptsPerGuest,2);assert.equal(report.marketing.segments.repeatRecent,1);assert.equal(report.marketing.lifetimeValue,null);assert.equal(report.marketing.campaignROI,null);
 const mixed=await create([record,{...record,id:"anonymous",guest:null}]).report({start:"2026-12-11",end:"2026-12-11"});assert.equal(mixed.identifiedGuestSalesAmount,91);assert.equal(mixed.anonymousSalesAmount,91);assert.equal(mixed.marketing.intelligence.averageCheck,91);assert.equal(mixed.marketing.intelligence.identificationRate,50);assert.equal(mixed.marketing.intelligence.identifiedRevenueShare,50);assert.equal(mixed.marketing.intelligence.daily[0].receipts,2);assert.equal(mixed.marketing.intelligence.recencyFrequency.segments.recentSingle,1);assert.equal(mixed.marketing.intelligence.sampleWarning,true);assert.equal(mixed.marketing.intelligence.observedRfm.monetaryMedian,91);assert.equal(mixed.marketing.intelligence.observedRfm.segments.other,1);assert.equal(report.repeatGuests,1);assert.equal(report.mapping,"point_matched");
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
 assert.equal((await run({...message,text:"Привет"},false)).status,200);
 assert.equal((await run(message,null)).status,503);
 await run(message,true,"production");
 await run({...message,chat:{type:"private"}},true);
 assert.deepEqual(log,["telegram webhook accepted_or_duplicate","telegram webhook binding_rejected","telegram webhook group_filtered","telegram webhook ingest_failed"]);
});
