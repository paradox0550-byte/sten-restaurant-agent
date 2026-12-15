import {randomUUID} from "node:crypto";
import {dispatchEnabled,runTelegramDispatch} from "./telegram/dispatch-worker.js";
import {createConnectRuntime,createConnectedAdapters,errorCode,runConnectScheduler} from "./connect-runtime.js";
const enabled=e=>e.DUMICH_DEPLOYMENT_ENV==="dev"&&e.DUMICH_CONNECT_ENABLED==="true"&&e.DUMICH_AUTONOMOUS_SYNC_ENABLED==="true";
const notifyEnabled=e=>e.DUMICH_CONNECT_TELEGRAM_ENABLED==="true"&&e.DUMICH_TELEGRAM_ENABLED==="true"&&e.DUMICH_CONNECT_NOTIFY_ENABLED==="true"&&e.DUMICH_CONNECT_NOTIFY_WORKER_ENABLED==="true";
const flags=e=>[e.DUMICH_IIKO_ENABLED==="true",e.DUMICH_CONNECT_REMARKED_ENABLED==="true",e.DUMICH_CONNECT_TELEGRAM_ENABLED==="true"&&e.DUMICH_TELEGRAM_ENABLED==="true",false];
const allowedErrors=new Set(["AUTH_DENIED","RATE_LIMIT","UPSTREAM_UNAVAILABLE","PERMISSION_UNVERIFIED","VAULT_UNAVAILABLE","INVALID_RESPONSE"]);
function countsOnly(x,keys){
 if(!x||typeof x!=="object"||!keys.every(k=>Number.isSafeInteger(x[k])&&x[k]>=0))throw Error("invalid_phase_result");
 return Object.fromEntries(keys.map(k=>[k,x[k]]));
}
const queryResult=async(pool,sql,args=[])=> (await pool.query(sql,args)).rows[0]?.result;
export async function readEngineStatus({pool,actor}){
 if(!["owner","admin"].includes(actor?.role)||!actor.id||!actor.tenantId)throw Object.assign(Error("forbidden"),{status:403});
 const c=await pool.connect();let discard;
 try{
 await c.query("BEGIN");
 await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
 const result=await queryResult(c,"SELECT dumich_connect.engine_status() AS result");
 await c.query("COMMIT");return {...result,connections:(result?.connections??[]).filter(item=>item.provider!=="yougile")};
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
}
export async function runHealthProbe({enginePool,pool,runId,env,adapters=createConnectedAdapters(),runtimeFactory=createConnectRuntime}){
 const item=(await enginePool.query("SELECT * FROM dumich_connect.engine_health_due($1::uuid,$2,$3,$4,$5)",[runId,...flags(env)])).rows[0];
 if(!item)return {healthy:0,error:0,unverified:0,skipped:1};
 let status,err=null;
 try{
 const runtime=runtimeFactory({pool,actor:{tenantId:item.tenant_id,id:item.actor_id,role:"admin"},env,adapters});
 const result=await runtime.withActiveConnection(item.connection_id,item.provider,async({row,credentials})=>{
  if(String(row.revision)!==String(item.revision))throw Error("revision_changed");
  return adapters.check(row,credentials);
 });
 status=result.verified===true?"healthy":"unverified";
 if(status!=="healthy")err=allowedErrors.has(result.errorCode)?result.errorCode:"PERMISSION_UNVERIFIED";
 }catch(e){status="error";err=errorCode(e);}
 const stored=await queryResult(enginePool,"SELECT dumich_connect.engine_health_finish($1::uuid,$2,$3::uuid,$4::bigint,$5,$6,$7) AS result",[runId,item.tenant_id,item.connection_id,item.revision,item.actor_id,status,err]);
 const result={healthy:0,error:0,unverified:0,skipped:0};result[stored?status:"skipped"]=1;return result;
}
// No static dependency on the notification PR: optional phase fails closed until 025/code are present.
async function runNotify(options){
 const {runConnectedNotifications}=await import("./connect-notifications.js");
 return runConnectedNotifications(options);
}
export async function runAutonomousSync({enginePool,pool,schedulerPool,notifyPool,env=process.env,syncRunner=runConnectScheduler,notifyRunner=runNotify,healthRunner=runHealthProbe,dispatchRunner=runTelegramDispatch}){
 if(!enabled(env))throw Error("engine_disabled");
 if(!enginePool||!pool||enginePool===pool)throw Error("separate_engine_identity_required");
 const runId=randomUUID();
 const lease=(op,status=null,summary={})=>queryResult(enginePool,"SELECT dumich_connect.engine_lease($1,$2::uuid,$3,$4::jsonb) AS result",[op,runId,status,JSON.stringify(summary)]);
 if(!await lease("acquire"))return {status:"busy",phases:{}};
 const summary={};let failed=0,completed=0,lost=false;
 async function phase(name,allowed,fn,keys,badKeys){
  if(!allowed){summary[name]={status:"disabled"};return;}
  if(!await lease("renew")){lost=true;throw Error("lease_lost");}
  try{
  const counts=countsOnly(await fn(),keys);
  const degraded=badKeys.some(k=>counts[k]>0);if(degraded)failed++;else completed++;
  summary[name]={status:degraded?"degraded":"success",counts};
  }catch{failed++;summary[name]={status:"error",code:"PHASE_UNAVAILABLE"};}
 }
 try{
  // Notifications first: time-sensitive; max 20 claims. Sync and probe each one connection per tick.
  await phase("notifications",notifyEnabled(env),()=>{
   if(!notifyPool||notifyPool===pool||notifyPool===enginePool||notifyPool===schedulerPool)throw Error("separate_notification_identity_required");
   return notifyRunner({pool:notifyPool,env,limit:20});
  },["planned","sent","failed","uncertain","cancelled","retry"],["failed","uncertain"]);
  if(dispatchEnabled(env))await phase("telegramDispatch",true,()=>dispatchRunner({enginePool,pool,runId,env,limit:1}),["sent","failed","uncertain","cancelled"],["failed","uncertain"]);
  await phase("sync",env.DUMICH_CONNECT_SCHEDULER_ENABLED==="true"&&(flags(env)[0]||flags(env)[1]),()=>{
   if(!schedulerPool||schedulerPool===pool||schedulerPool===enginePool)throw Error("separate_sync_identity_required");
   return syncRunner({schedulerPool,pool,env,limit:1,filteredDue:true});
  },["success","error","skipped"],["error"]);
  if(env.DUMICH_TELEGRAM_REPLY_PURGE_ENABLED==="true")await phase("replyRetention",true,async()=>({deleted:await queryResult(enginePool,"SELECT dumich_telegram.purge_expired_replies($1::uuid) AS result",[runId])}),["deleted"],[]);
  await phase("health",env.DUMICH_AUTONOMOUS_HEALTH_ENABLED==="true"&&flags(env).some(Boolean),()=>healthRunner({enginePool,pool,runId,env}),["healthy","error","unverified","skipped"],["error","unverified"]);
 }catch{failed++;summary.engine={status:"error",code:lost?"LEASE_LOST":"ENGINE_UNAVAILABLE"};}
 const status=failed?(completed?"partial":"failed"):"success";
 if(lost||!await lease("finish",status,summary))return {status:"uncertain",phases:summary};
 return {status,phases:summary};
}

/** Real scheduler smoke: no application pool, provider adapters, credentials or external I/O. */
export async function runAutonomousSmoke({enginePool,env=process.env}){
 if(env.DUMICH_TELEGRAM_REPLY_PURGE_ENABLED==="true"||!enabled(env)||env.DUMICH_AUTONOMOUS_SMOKE_ONLY!=="true"||env.DUMICH_CONNECT_SCHEDULER_ENABLED==="true"||env.DUMICH_AUTONOMOUS_HEALTH_ENABLED==="true"||env.DUMICH_CONNECT_NOTIFY_WORKER_ENABLED==="true"||env.DUMICH_TELEGRAM_DISPATCH_ENABLED==="true"||flags(env).some(Boolean))throw Error("smoke_requires_disabled_providers");
 if(!enginePool)throw Error("separate_engine_identity_required");
 const runId=randomUUID();
 const lease=(op,status=null,summary={})=>queryResult(enginePool,"SELECT dumich_connect.engine_lease($1,$2::uuid,$3,$4::jsonb) AS result",[op,runId,status,JSON.stringify(summary)]);
 if(!await lease("acquire"))return {status:"busy"};
 const summary={smokeTest:true,externalRequests:0,phases:{notifications:{status:"disabled"},sync:{status:"disabled"},health:{status:"disabled"}}};
 if(!await lease("finish","success",summary))return {status:"uncertain"};
 return {status:"success"};
}
