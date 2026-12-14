import test from "node:test";
import assert from "node:assert/strict";
import {createNeonAutonomousHandler,verifiedDevUrl,validateRuntimeRole,validateSyncExecutionRole} from "../src/integrations/neon-autonomous-handler.js";
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_AUTONOMOUS_SYNC_ENABLED:"true",DUMICH_NEON_TRIGGER_ENABLED:"true",DUMICH_NEON_DEV_TRIGGER_ID:"trigger-fixture",DUMICH_NEON_DEV_DB_HOST:"dev.example.test"};
const now=Date.parse("2026-12-13T09:00:00Z"),body={version:1,invocation_id:"fixture-id",trigger:{type:"schedule",id:"trigger-fixture",name:"dumich-autonomous-dev"},data:{scheduled_at:"2026-12-13T09:00:00Z"}};
const req=(b=body,id="fixture-id",path="/tick")=>new Request("https://fixture.example"+path,{method:"POST",headers:{"content-type":"application/json",...(id?{"x-neon-trigger-invocation-id":id}:{})},body:JSON.stringify(b)});
test("Neon-only trigger guard, exact configured trigger, stale replay, disabled environment",async()=>{
 let n=0;const h=createNeonAutonomousHandler({env,now:()=>now,run:async()=>{n++;return {status:"success",secret:"not-output"};}});
 assert.equal((await h(req(body,""))).status,401);
 assert.equal((await h(req({...body,invocation_id:"other"}))).status,403);
 assert.equal((await h(req({...body,trigger:{...body.trigger,id:"other"}}))).status,403);
 assert.equal((await h(req(body,"fixture-id","/other"))).status,404);
 assert.equal((await (await h(req({...body,data:{scheduled_at:"2026-12-13T08:00:00Z"}}))).json()).status,"stale_ignored");
 assert.deepEqual(await (await h(req())).json(),{status:"success"});assert.equal(n,1);
 const disabled=createNeonAutonomousHandler({env:{...env,DUMICH_DEPLOYMENT_ENV:"production"},run:async()=>{throw Error("must not run");}});
 assert.equal((await disabled(req())).status,503);
});
test("strict DB host/user/TLS, no fallback or extra URL options",()=>{
 const good="postgresql://dumich_engine_dev:fixture@dev.example.test/neondb?sslmode=require";
 assert.equal(verifiedDevUrl(good,env.DUMICH_NEON_DEV_DB_HOST,"dumich_engine_dev"),good);
 for(const v of [good.replace("dev.example","prod.example"),good.replace("dumich_engine_dev","neondb_owner"),good.replace("sslmode=require","sslmode=disable"),good+"&options=-c%20role%3Downer",good+"&host=other.example"])assert.throws(()=>verifiedDevUrl(v,env.DUMICH_NEON_DEV_DB_HOST,"dumich_engine_dev"));
});
test("rejects elevated or mismatched role before worker execution",async()=>{
 await assert.rejects(validateRuntimeRole({query:async()=>({rows:[{role:"neondb_owner",db:"neondb",restricted:false}]})},"dumich_engine_dev","dumich_engine_worker"));
 const p={query:async(sql)=>({rows:[sql.includes("pg_has_role")?{permitted:true}:{role:"dumich_engine_dev",db:"neondb",restricted:true}]})};
 await validateRuntimeRole(p,"dumich_engine_dev","dumich_engine_worker");
});

test("scoped sync executor rejects direct app membership and excess ACL",async()=>{
 await validateSyncExecutionRole({query:async()=>({rows:[{safe:true}]})});
 await assert.rejects(validateSyncExecutionRole({query:async()=>({rows:[{safe:false}]})}),/dev_sync_execution_acl/);
});

test("worker executor requires restricted function and denies direct manage",async()=>{
 let sql="";
 await validateSyncExecutionRole({query:async q=>{sql=q;return {rows:[{safe:true}]};}});
 assert.match(sql,/has_function_privilege\(current_user,'dumich_connect\.worker_manage\(text,uuid,jsonb\)','EXECUTE'\)/);
 assert.match(sql,/NOT has_function_privilege\(current_user,'dumich_connect\.manage\(text,uuid,jsonb\)','EXECUTE'\)/);
});

test("startup logs allow only fixed reasons and never expose failure details to callers",async()=>{
 const {startupReason}=await import("../src/integrations/neon-autonomous-handler.js");
 const error=Object.assign(Error("sensitive connection details"),{code:"28P01"});
 assert.equal(startupReason(error),"28P01");
 assert.equal(startupReason({code:"private data",message:"private data"}),"unknown");
 assert.equal(startupReason(Error("dev_sync_execution_acl")),"dev_sync_execution_acl");
 const response=await createNeonAutonomousHandler({env,now:()=>now,run:async()=>{throw error;}})(req());
 assert.equal(response.status,503);
 assert.deepEqual(await response.json(),{status:"unavailable"});
});

test("only the exact direct Dev compute may be normalized to the configured pooler",()=>{
 const host="ep-royal-mountain-bg0ntrfi.c-9.eu-central-1.aws.neon.tech";
 const pooled=host.replace(".c-9","-pooler.c-9");
 const role="dumich_engine_dev";
 const direct="postgresql://"+role+":fixture@"+host+"/neondb?channel_binding=require&sslmode=require";
 assert.equal(verifiedDevUrl(direct,pooled,role),direct.replace(host,pooled));
 for(const url of [direct.replace(host,"other."+host),direct.replace(host,host+".invalid"),direct.replace(host,host+":5433"),direct+"&sslmode=disable",direct+"&host="+host,direct.replace(role,"other")]){
  assert.throws(()=>verifiedDevUrl(url,pooled,role));
 }
 assert.throws(()=>verifiedDevUrl(direct,pooled.replace("royal","foreign"),role));
});
