import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {runAutonomousSync,runHealthProbe,runAutonomousSmoke} from "../src/integrations/autonomous-sync.js";
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_CONNECT_ENABLED:"true",DUMICH_AUTONOMOUS_SYNC_ENABLED:"true",DUMICH_CONNECT_SCHEDULER_ENABLED:"true",DUMICH_IIKO_ENABLED:"true",DUMICH_AUTONOMOUS_HEALTH_ENABLED:"true",DUMICH_CONNECT_TELEGRAM_ENABLED:"true",DUMICH_TELEGRAM_ENABLED:"true",DUMICH_CONNECT_NOTIFY_ENABLED:"true",DUMICH_CONNECT_NOTIFY_WORKER_ENABLED:"true"};
const sync={success:1,error:0,skipped:0},notify={planned:2,sent:2,failed:0,uncertain:0,cancelled:0,retry:0},health={healthy:1,error:0,unverified:0,skipped:0};
function fixture({busy=false,lost=false}={}){
 const calls=[];let renew=0;
 const enginePool={query:async(sql,args)=>{calls.push(args);return {rows:[{result:args[0]==="acquire"?!busy:args[0]==="renew"?!(lost&&++renew===2):true}]};}};
 return {calls,enginePool,pool:{},schedulerPool:{},notifyPool:{}};
}
test("engine runs three bounded phases once with a durable lease; stores counts only",async()=>{
 const f=fixture(),order=[];
 const r=await runAutonomousSync({...f,env,notifyRunner:async o=>{order.push("notify");assert.equal(o.limit,20);return {...notify,token:"never-log"};},syncRunner:async o=>{order.push("sync");assert.equal(o.limit,1);assert.equal(o.filteredDue,true);return sync;},healthRunner:async()=>{order.push("health");return health;}});
 assert.equal(r.status,"success");assert.deepEqual(order,["notify","sync","health"]);
 assert.deepEqual(f.calls.map(x=>x[0]),["acquire","renew","renew","renew","finish"]);assert.ok(!JSON.stringify(f.calls).includes("never-log"));
});
test("busy lease skips all work, production rejects, lost lease stops further phases",async()=>{
 const f=fixture({busy:true}),never=async()=>{throw Error("must not run");};
 assert.equal((await runAutonomousSync({...f,env,syncRunner:never,notifyRunner:never,healthRunner:never})).status,"busy");
 await assert.rejects(runAutonomousSync({...f,env:{...env,DUMICH_DEPLOYMENT_ENV:"production"}}),/engine_disabled/);
 const g=fixture({lost:true});let ran=0;
 const r=await runAutonomousSync({...g,env,notifyRunner:async()=>notify,syncRunner:async()=>{ran++;return sync;},healthRunner:async()=>{ran++;return health;}});
 assert.equal(r.status,"uncertain");assert.equal(ran,0);assert.ok(!g.calls.some(x=>x[0]==="finish"));
});
test("notification failure does not stop finance or health; sensitive error text never returned",async()=>{
 const f=fixture();
 const r=await runAutonomousSync({...f,env,notifyRunner:async()=>{throw Error("private upstream token");},syncRunner:async()=>sync,healthRunner:async()=>health});
 assert.equal(r.status,"partial");assert.equal(r.phases.notifications.code,"PHASE_UNAVAILABLE");assert.equal(r.phases.sync.status,"success");assert.ok(!JSON.stringify(r).includes("private upstream token"));
});
test("health reuses only the selected active actor and connection revision without changing connection",async()=>{
 const id=randomUUID(),item={tenant_id:"a",connection_id:id,provider:"telegram",revision:5,actor_id:"alice"};let stored;
 const enginePool={query:async(sql,args)=>{if(sql.includes("health_due"))return {rows:[item]};stored=args;return {rows:[{result:true}]};}};
 const result=await runHealthProbe({enginePool,pool:{},runId:randomUUID(),env,adapters:{check:async()=>({verified:true})},runtimeFactory:({actor})=>{assert.deepEqual(actor,{tenantId:"a",id:"alice",role:"admin"});return {withActiveConnection:async(k,p,work)=>{assert.equal(k,id);assert.equal(p,"telegram");return work({row:{revision:5},credentials:{token:"fixture"}});}};}});
 assert.equal(result.healthy,1);assert.equal(stored[3],5);assert.equal(stored[5],"healthy");assert.equal(stored[6],null);
});

test("smoke uses only engine lease and refuses enabled business phases",async()=>{
 const f=fixture(),e={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_CONNECT_ENABLED:"true",DUMICH_AUTONOMOUS_SYNC_ENABLED:"true",DUMICH_AUTONOMOUS_SMOKE_ONLY:"true"};
 assert.deepEqual(await runAutonomousSmoke({enginePool:f.enginePool,env:e}),{status:"success"});
 assert.deepEqual(f.calls.map(x=>x[0]),["acquire","finish"]);
 assert.equal(JSON.parse(f.calls[1][3]).externalRequests,0);
 await assert.rejects(runAutonomousSmoke({enginePool:f.enginePool,env:{...e,DUMICH_IIKO_ENABLED:"true"}}),/smoke_requires_disabled_providers/);
 await assert.rejects(runAutonomousSmoke({enginePool:f.enginePool,env:{...e,DUMICH_CONNECT_NOTIFY_WORKER_ENABLED:"true"}}),/smoke_requires_disabled_providers/);
});

test("Dev dispatch-only activation does not run other business phases",async()=>{
 const f=fixture();let calls=0;
 const activation={...env,DUMICH_CONNECT_SCHEDULER_ENABLED:"false",DUMICH_CONNECT_NOTIFY_WORKER_ENABLED:"false",DUMICH_AUTONOMOUS_HEALTH_ENABLED:"false",DUMICH_TELEGRAM_MULTI_CHAT_ENABLED:"true",DUMICH_TELEGRAM_DISPATCH_ENABLED:"true"};
 const never=async()=>{throw Error("unexpected business phase");};
 const r=await runAutonomousSync({...f,env:activation,syncRunner:never,notifyRunner:never,healthRunner:never,dispatchRunner:async o=>{calls++;assert.equal(o.limit,1);return {sent:0,failed:0,uncertain:0,cancelled:0};}});
 assert.equal(r.status,"success");assert.equal(calls,1);assert.equal(r.phases.telegramDispatch.status,"success");assert.equal(r.phases.sync.status,"disabled");assert.equal(r.phases.notifications.status,"disabled");assert.equal(r.phases.health.status,"disabled");
});
