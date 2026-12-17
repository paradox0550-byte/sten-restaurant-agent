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
 const runtime=createConnectRuntime({pool:fakePool((op,k,b)=>{saved=b;return {ok:true};}),actor,env,adapters:{organizations:async()=>[{id:externalId}]}});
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

test("only the selected tenant, connection and source generation can request archived ReMarked days",async()=>{
 const {createHash}=await import("node:crypto");
 const {vaultFor}=await import("../src/integrations/connect-runtime.js");
 const target=(tenant,k,revision)=>createHash("sha256").update(JSON.stringify([tenant,k,String(revision)])).digest("hex");
 const env={DUMICH_CONNECT_ACTIVE_VERSION:"v1",DUMICH_CONNECT_KEYS_JSON:JSON.stringify({v1:randomBytes(32).toString("hex")}),
  DUMICH_CONNECT_REMARKED_ENABLED:"true",DUMICH_WORKER_SCOPED_EXECUTION:"true",
  DUMICH_REMARKED_HISTORY_ENABLED:"true",DUMICH_REMARKED_HISTORY_KEY:randomBytes(32).toString("hex"),
  DUMICH_REMARKED_HISTORY_DAYS:"1",DUMICH_REMARKED_BACKFILL_FROM:"2024-01-01"};
 const scope={tenantId:actor.tenantId,objectId,provider:"remarked",connectionId:id};
 const row={tenant_id:actor.tenantId,connection_id:id,object_id:objectId,revision:"2",external_id:"42",provider:"remarked",
  envelope:vaultFor(env).seal(scope,{purchasesToken:"fixture"})};
 for(const [hash,expected,generation] of [
  [target(actor.tenantId,id,2),"2024-01-01"],[target(actor.tenantId,id,1),"2026-03-01"],
  [target("tenant-b",id,2),"2026-03-01"],[target(actor.tenantId,randomUUID(),2),"2026-03-01"],
  [target(actor.tenantId,id,1),"2024-01-01",1],[target(actor.tenantId,id,2),"2026-03-01",1]
 ]){
  row.history_revision=generation;
  let loaded,claim;
  const pool={connect:async()=>({release(){},async query(sql,p){
   if(sql.includes("worker_manage")){
    if(p[0]==="claim")claim=JSON.parse(p[2]).claimId;
    return {rows:[{result:p[0]==="resolve"?row:true}]};
   }
   if(sql.includes("worker_history")){
    assert.equal(p[0],"coverage");assert.equal(p[3],claim);
    return {rows:[{result:p[4]==="2026-03-01"?[p[4]]:[]}]};
   }
   return {rows:[]};
  }})};
  const runtime=createConnectRuntime({pool,actor,env:{...env,DUMICH_REMARKED_BACKFILL_TARGET:hash},
   adapters:{guestSales:async(_row,_credentials,period)=>{loaded=period.start;return {};}}});
  assert.deepEqual(await runtime.runDue(id,new Date("2026-03-02T09:00:00Z")),{status:"success"});
  assert.equal(loaded,expected);
 }
});

test("Manual history loading resumes by verified coverage and rejects stale revisions",async()=>{
 const {vaultFor}=await import("../src/integrations/connect-runtime.js");
 const env={DUMICH_CONNECT_ACTIVE_VERSION:"v1",DUMICH_CONNECT_KEYS_JSON:JSON.stringify({v1:randomBytes(32).toString("hex")}),DUMICH_REMARKED_HISTORY_ENABLED:"true",DUMICH_REMARKED_HISTORY_KEY:randomBytes(32).toString("hex")};
 const row={tenant_id:actor.tenantId,connection_id:id,object_id:objectId,revision:"4",external_id:"42",provider:"remarked",
  envelope:vaultFor(env).seal({tenantId:actor.tenantId,objectId,provider:"remarked",connectionId:id},{purchasesToken:"fixture"})};
 const days=new Set();let pulls=0;
 const pool={connect:async()=>({release(){},async query(sql,p){
  if(sql.includes("dumich_connect.manage"))return {rows:[{result:row}]};
  if(sql.includes("history_coverage"))return {rows:[{result:[...days]}]};
  if(sql.includes("history_write")){assert.equal(p[1],"4");for(let day=p[2];day<=p[3];day=new Date(Date.parse(day)+86400000).toISOString().slice(0,10))days.add(day);}
  return {rows:[]};
 }})};
 const runtime=createConnectRuntime({pool,actor,env,adapters:{guestSales:async(_row,_credentials,period,sink)=>{pulls++;await sink.persist({period,records:[]});return {period};}}});
 const request={start:"2025-01-01",end:"2025-01-08",revision:4,mode:"repair"};
 await assert.rejects(runtime.historyStep(id,{...request,revision:3}),/revision_changed/);
 assert.equal(pulls,0);
 assert.equal((await runtime.historyStep(id,request)).coverage.coveredDays,7);
 assert.equal((await runtime.historyStep(id,request)).coverage.complete,true);
 assert.equal((await runtime.historyStep(id,request)).window,null);
 assert.equal(pulls,2);
 const report=await runtime.guestSales(id,{start:"2025-01-01",end:"2025-01-08"});
 assert.equal(report.historySaved,true);
});

test("API without the worker history key queues work without generating or exposing a secret",async()=>{
 const {vaultFor}=await import("../src/integrations/connect-runtime.js");
 const env={DUMICH_CONNECT_ACTIVE_VERSION:"v1",DUMICH_CONNECT_KEYS_JSON:JSON.stringify({v1:randomBytes(32).toString("hex")}),DUMICH_REMARKED_HISTORY_ENABLED:"true"};
 const row={tenant_id:actor.tenantId,connection_id:id,object_id:objectId,revision:"4",external_id:"42",provider:"remarked",
  envelope:vaultFor(env).seal({tenantId:actor.tenantId,objectId,provider:"remarked",connectionId:id},{purchasesToken:"fixture"})};
 let queued=0;
 const pool={connect:async()=>({release(){},async query(sql,p){
  if(sql.includes("dumich_connect.manage"))return {rows:[{result:row}]};
  if(sql.includes("dumich_connect.history_request(")){queued++;assert.deepEqual(p,[id,4,"2025-01-01","2025-01-08","repair"]);return {rows:[{result:{queued:true,coverage:{coveredDays:0,expectedDays:8,complete:false}}}]};}
  return {rows:[]};
 }})};
 const runtime=createConnectRuntime({pool,actor,env,adapters:{guestSales:async()=>{throw Error("Provider must be accessed only by the worker");}}});
 const result=await runtime.historyStep(id,{start:"2025-01-01",end:"2025-01-08",revision:4,mode:"repair"});
 assert.equal(result.queued,true);assert.equal(result.coverage.coveredDays,0);assert.equal(queued,1);
});
