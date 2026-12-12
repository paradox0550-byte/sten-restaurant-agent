import test from "node:test";
import assert from "node:assert/strict";
import {settingsOf,createConnectedAdapters,yesterday,errorCode,createConnectRuntime,runConnectScheduler} from "../src/integrations/connect-runtime.js";
import {randomUUID,randomBytes} from "node:crypto";
const objectId=randomUUID(),externalId=randomUUID(),id=randomUUID(),actor={id:"actor-a",tenantId:"tenant-a",role:"owner"};
const config={objectId,externalId,provider:"iiko",label:"Restaurant",revision:0,settings:{currency:"RUB",taxBasis:"gross"},credentials:{appId:"fixture-app",clientSecret:"fixture-secret",apiKey:"fixture-key"}};
const response=data=>new Response(JSON.stringify(data),{status:200});
test("provider fields and scope are strictly allowlisted",()=>{
 assert.equal(settingsOf(config).objectId,objectId);
 assert.throws(()=>settingsOf({...config,tenantId:"other"}));
 assert.throws(()=>settingsOf({...config,externalId:"https://example.com"}));
 assert.throws(()=>settingsOf({...config,credentials:{...config.credentials,extra:"x"}}));
 assert.throws(()=>settingsOf({...config,credentials:undefined}));
 assert.throws(()=>settingsOf({...config,provider:"gmail"}));
});
test("Telegram diagnostics checks actual chat membership without sending a message",async()=>{
 const calls=[];const a=createConnectedAdapters({fetchImpl:async(url,options)=>{calls.push({url,options});return response({ok:true,result:calls.length===1?{id:12345,is_bot:true}:{status:"administrator"}});}});
 const token="12345:"+randomBytes(24).toString("base64url");
 const r=await a.check({provider:"telegram",external_id:"-123"},{token});
 assert.equal(r.verified,true);assert.equal(r.health.messageAccess,"not_checked");assert.equal(calls.length,2);
 assert.ok(calls.every(c=>c.options.method==="GET"&&c.options.redirect==="error"));
 assert.match(calls[1].url,/getChatMember\?chat_id=-123/);
});
test("YouGile checks mapped project and rejects absent project",async()=>{
 const a=createConnectedAdapters({fetchImpl:async()=>response({content:[{id:"project-a"}],paging:{next:false}})});
 assert.equal((await a.check({provider:"yougile",external_id:"project-a"},{apiKey:"fixture"})).verified,true);
 await assert.rejects(a.check({provider:"yougile",external_id:"project-b"},{apiKey:"fixture"}),/PERMISSION_UNVERIFIED/);
});
test("unavailable providers are not falsely reported as connected",async()=>{
 let count=0;const a=createConnectedAdapters({fetchImpl:async()=>{count++;return response({status:"ok"});}});
 assert.equal((await a.check({provider:"premium_bonus"},{apiKey:"fixture"})).verified,false);
 assert.equal(count,0);
 assert.equal((await a.check({provider:"remarked"},{cashboxToken:"fixture"})).verified,false);
 assert.equal(count,1);
});
test("schedule period uses previous local calendar day; upstream errors sanitized",()=>{
 assert.equal(yesterday("Asia/Tokyo",new Date("2026-12-12T18:00:00Z")),"2026-12-12");
 assert.equal(errorCode({upstreamStatus:429,message:"private"}),"RATE_LIMIT");
 assert.equal(errorCode({upstreamStatus:403}),"AUTH_DENIED");
});
function fakePool(fn){return {connect:async()=>({query:async(sql,params)=>sql.includes("dumich_connect.manage")?{rows:[{result:await fn(params[0],params[1],JSON.parse(params[2]))}]}:{rows:[]},release(){}})};}
test("save uses original vault envelope and never sends plaintext to DB",async()=>{
 let saved;const env={DUMICH_CONNECT_ACTIVE_VERSION:"v1",DUMICH_CONNECT_KEYS_JSON:JSON.stringify({v1:randomBytes(32).toString("hex")})};
 const runtime=createConnectRuntime({pool:fakePool((op,k,b)=>{saved=b;return {ok:true};}),actor,env});
 await runtime.save(id,config);
 assert.equal(saved.envelope.keyVersion,"v1");assert.ok(saved.envelope.tag);assert.equal(saved.credentials,undefined);
 assert.ok(!JSON.stringify(saved).includes("fixture-secret"));
 assert.throws(()=>createConnectRuntime({pool:{},actor:{...actor,role:"viewer"},env}),/forbidden/);
});
test("due runner does not allow cross-tenant envelope or proceed on failed claim",async()=>{
 const current={tenant_id:actor.tenantId,connection_id:id,revision:1};const ops=[];
 const runtime=createConnectRuntime({pool:fakePool((op)=>{ops.push(op);return op==="resolve"?current:null;}),actor});
 assert.deepEqual(await runtime.runDue(id),{status:"skipped"});assert.deepEqual(ops,["resolve","claim"]);
});
