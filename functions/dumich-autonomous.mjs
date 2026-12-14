import {Pool} from "pg";
import {attachDatabasePool} from "@neon/functions";
import {runAutonomousSync,runAutonomousSmoke} from "../src/integrations/autonomous-sync.js";
import {createNeonAutonomousHandler,verifiedDevUrl,validateRuntimeRole,validateSyncExecutionRole} from "../src/integrations/neon-autonomous-handler.js";
const env=process.env;
const roles=[
 ["DUMICH_SYNC_EXEC_DATABASE_URL","dumich_sync_exec_dev",null],
 ["DUMICH_ENGINE_DATABASE_URL","dumich_engine_dev","dumich_engine_worker"],
 ["DUMICH_CONNECT_SCHEDULER_DATABASE_URL","dumich_schedule_dev","dumich_connect_scheduler"],
 ["DUMICH_NOTIFY_DATABASE_URL","dumich_notify_dev","dumich_notify_worker"]
];
let pools=null;
let smokePool=null;
async function run(){
 if(env.DUMICH_AUTONOMOUS_SMOKE_ONLY==="true"){
  if(!smokePool){
   smokePool=new Pool({connectionString:verifiedDevUrl(env.DUMICH_ENGINE_DATABASE_URL,env.DUMICH_NEON_DEV_DB_HOST,"dumich_engine_dev"),max:1,connectionTimeoutMillis:10000,query_timeout:20000});
   attachDatabasePool(smokePool);smokePool.on("error",()=>console.error("Autonomous smoke pool unavailable"));
  }
  await validateRuntimeRole(smokePool,"dumich_engine_dev","dumich_engine_worker");
  return runAutonomousSmoke({enginePool:smokePool,env});
 }
 // No use of the Neon-injected DATABASE_URL, which may have broad owner privileges.
 if(!pools){
  const urls=roles.map(([key,role])=>verifiedDevUrl(env[key],env.DUMICH_NEON_DEV_DB_HOST,role));
  if(new Set(urls).size!==urls.length)throw Error("separate_dev_identities");
  pools=urls.map(connectionString=>{
   const p=new Pool({connectionString,max:1,connectionTimeoutMillis:10000,query_timeout:20000});
   attachDatabasePool(p);p.on("error",()=>console.error("Autonomous Dev pool unavailable"));return p;
  });
 }
 for(const [i,[,role,group]] of roles.entries())await validateRuntimeRole(pools[i],role,group);
 await validateSyncExecutionRole(pools[0]);
 return runAutonomousSync({env:{...env,DUMICH_WORKER_SCOPED_EXECUTION:"true"},pool:pools[0],enginePool:pools[1],schedulerPool:pools[2],notifyPool:pools[3]});
}
export default createNeonAutonomousHandler({env,run});
