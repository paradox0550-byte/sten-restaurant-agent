import test from "node:test";
import assert from "node:assert/strict";
import {BUSINESS_MODULES,validateBusinessRecord,businessMetrics,validBusinessDate} from "../frontend/business-workspaces.js";
import {handleBusinessRequest} from "../src/api/business-handler.js";
const objectId="10000000-0000-4000-8000-000000000001",id="81000000-0000-4000-8000-000000000001";
const payload=m=>Object.fromEntries(BUSINESS_MODULES[m].fields.map(f=>[f.key,f.type==="choice"?f.options[0]:f.type==="number"?null:"fixture"]));
const entry=(m,p={})=>({id:null,objectId,title:"Fixture",workDate:"2026-12-13",status:"open",revision:0,payload:{...payload(m),...p}});
test("all seven typed journals accept legitimate input, reject unknown keys and forged scope",()=>{
 for(const m of Object.keys(BUSINESS_MODULES)){
  assert.equal(validateBusinessRecord(m,entry(m)).objectId,objectId);
  assert.throws(()=>validateBusinessRecord(m,{...entry(m),tenantId:"foreign"}));
  assert.throws(()=>validateBusinessRecord(m,entry(m,{unknown:1})));
  assert.throws(()=>validateBusinessRecord(m,{...entry(m),revision:1}));
 }
 assert.equal(validBusinessDate("2026-02-30"),false);
 assert.throws(()=>validateBusinessRecord("audits",entry("audits",{checks:2,passed:3})));
 assert.throws(()=>validateBusinessRecord("guests",entry("guests",{visits:2,guests:3})));
});
test("financial calculations do not treat missing amounts as zero",()=>{
 const p={revenue:6500000,cost:2100000,labor:2000000,rent:650000,other:850000,currency:"RUB"};
 const m=businessMetrics("finance",p);
 assert.equal(m[3][1],900000);
 assert.ok(Math.abs(m[2][1]-63.0769230769)<1e-8);
 assert.equal(businessMetrics("finance",{...p,other:null})[3][1],null);
 assert.equal(businessMetrics("audits",{checks:0,passed:0})[0][1],null);
 assert.equal(businessMetrics("marketing",{spend:0,revenue:10})[0][1],null);
});
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_BUSINESS_ENABLED:"true"},actor={id:"alice",tenantId:"tenant-a",role:"owner"},path="/v1/business/operations";
const json=(body,status=200)=>new Response(JSON.stringify(body),{status});
const run=(request,pool,over={})=>handleBusinessRequest({request,path,pool,actor,env,json,readJson:r=>r.json(),...over});
test("business API rejects disabled, unauthorized, foreign payload and invalid filters before DB",async()=>{
 const pool={connect:async()=>{throw Error("unexpected db");}};
 const req=new Request("https://fixture.test"+path+"?start=2026-12-01&end=2026-12-13");
 assert.equal((await run(req,pool,{actor:{...actor,role:"manager"}})).status,403);
 assert.equal((await run(req,pool,{env:{...env,DUMICH_DEPLOYMENT_ENV:"production"}})).status,503);
 assert.equal((await run(new Request("https://fixture.test"+path),pool)).status,400);
 const bad=new Request("https://fixture.test"+path,{method:"POST",body:JSON.stringify({...entry("operations"),tenantId:"foreign"})});
 assert.equal((await run(bad,pool)).status,400);
});
test("business API uses authenticated scope, parameterized write, commit and conflict rollback",async()=>{
 for(const conflict of [false,true]){
  const calls=[];let released=false;
  const pool={connect:async()=>({query:async(sql,args)=>{calls.push([sql,args]);if(sql.includes("save_record")){if(conflict)throw Object.assign(Error("conflict"),{code:"40001"});return {rows:[{revision:2}]};}return {rows:[]};},release:()=>{released=true;}})};
  const req=new Request("https://fixture.test"+path,{method:"POST",body:JSON.stringify({...entry("operations"),id,revision:1})});
  assert.equal((await run(req,pool)).status,conflict?409:200);
  assert.deepEqual(calls[1][1],["tenant-a","alice"]);
  assert.equal(calls[2][1][0],id);
  assert.equal(calls.at(-1)[0],conflict?"ROLLBACK":"COMMIT");
  assert.equal(released,true);
 }
});
