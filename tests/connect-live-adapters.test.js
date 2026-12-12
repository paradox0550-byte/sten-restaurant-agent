import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,randomBytes} from "node:crypto";
import {createHash} from "node:crypto";
import {activateTelegramWebhook,connectedTelegramWebhook,webhookUrl} from "../src/integrations/connect-telegram.js";
import {createScopedYouGile} from "../src/integrations/connect-yougile.js";
import {createApprovedYouGileTaskService} from "../src/integrations/yougile/approved-task-service.js";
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
test("YouGile restricts boards and columns and makes one write attempt",async()=>{
 const calls=[];const a=createScopedYouGile({apiKey:"fixture",projectId:"P1",assertCurrent:async()=>{},fetchImpl:async(url,options)=>{
 const path=new URL(url).pathname;calls.push({path,method:options.method});
 if(path.endsWith("projects"))return response({content:[{id:"P1"},{id:"P2"}]});
 if(path.endsWith("boards"))return response({content:[{id:"B1",projectId:"P1"},{id:"B2",projectId:"P2"}]});
 if(path.endsWith("columns"))return response({content:[{id:"C1",boardId:"B1"},{id:"C2",boardId:"B2"}]});
 return new Response("{}",{status:503});
 }});
 assert.deepEqual((await a.boards()).map(x=>x.id),["B1"]);
 assert.deepEqual((await a.columns("B1")).map(x=>x.id),["C1"]);
 await assert.rejects(a.columns("B2"),/board_not_accessible/);
 await assert.rejects(a.authorizeDestination({projectId:"P1",boardId:"B1",columnId:"C2"}),/column_not_accessible/);
 await assert.rejects(a.createTask({title:"Fixture",columnId:"C1",idempotencyKey:"x"}));
 assert.equal(calls.filter(x=>x.method==="POST").length,1);
});
test("approval scope is included in fingerprint and cannot be executed via legacy path",async()=>{
 let approval,created=0;
 const store={createApproval:async(a)=>{approval=a;},consumeApproval:async()=>approval,markSucceeded:async()=>{},markFailed:async()=>{},appendAudit:async()=>{}};
 const client={createTask:async()=>{created++;return {id:"T"};}};
 const scope={connectionId:id,objectId:randomUUID(),projectId:"P1",revision:3};
 const a=createApprovedYouGileTaskService({client,store,connectionScope:scope,authorizeDestination:async()=>{}});
 const draft=await a.prepare({tenantId:"A",actorId:"alice",title:"Fixture",destination:{projectId:"P1",boardId:"B",columnId:"C"}});
 assert.deepEqual(approval.payload.connectionScope,scope);
 const legacy=createApprovedYouGileTaskService({client,store});
 await assert.rejects(legacy.executeApproved({tenantId:"A",actorId:"alice",approvalId:draft.approvalId,approvedFingerprint:draft.fingerprint}),/scope mismatch/);
 assert.equal(created,0);
});
test("ReMarked aggregates exact point only, omits personal identifiers, rejects wrong point",async()=>{
 const record={id:"receipt-1",point:"100",date:"2026-12-11 13:00:00",order_type:"sales",order_sum:"100.00",discount_sum:"10.00",increase_sum:"1.00",guest:{id:"guest-id",fio:"Private Guest",phone:"private-phone"}};
 const create=rows=>createRemarkedPurchasesAdapter({token:"fixture",point:"100",fetchImpl:async(url,options)=>{
 const b=JSON.parse(options.body);assert.equal(b.params.point,"100");assert.equal(b.params.with_items,false);assert.equal(b.method,"PurchasesApi.GetPurchasesData");
 return response({jsonrpc:"2.0",id:b.id,result:{status:"ok",data:rows}});
 }});
 const report=await create([record,{...record,id:"receipt-2"}]).report({start:"2026-12-11",end:"2026-12-11"});
 assert.equal(report.salesAmount,182);assert.equal(report.repeatGuests,1);assert.equal(report.mapping,"point_matched");
 assert.ok(!JSON.stringify(report).includes("guest-id"));assert.ok(!JSON.stringify(report).includes("Private Guest"));
 await assert.rejects(create([{...record,point:"200"}]).report({start:"2026-12-11",end:"2026-12-11"}),/PERMISSION_UNVERIFIED/);
});
