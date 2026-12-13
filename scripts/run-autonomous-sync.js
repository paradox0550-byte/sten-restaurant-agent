import {Pool} from "pg";
import {runAutonomousSync} from "../src/integrations/autonomous-sync.js";
const env=process.env;
const names=["DUMRAUF_DATABASE_URL","DUMICH_ENGINE_DATABASE_URL",...(env.DUMICH_CONNECT_SCHEDULER_ENABLED==="true"?["DUMICH_CONNECT_SCHEDULER_DATABASE_URL"]:[]),...(env.DUMICH_CONNECT_NOTIFY_WORKER_ENABLED==="true"?["DUMICH_NOTIFY_DATABASE_URL"]:[])];
const valid=env.DUMICH_DEPLOYMENT_ENV==="dev"&&env.DUMICH_CONNECT_ENABLED==="true"&&env.DUMICH_AUTONOMOUS_SYNC_ENABLED==="true"&&names.every(n=>env[n])&&new Set(names.map(n=>env[n])).size===names.length;
if(!valid){console.error("Autonomous engine disabled or distinct Dev DB identities unavailable");process.exitCode=1;}
else{
 const pools=new Map(names.map(n=>[n,new Pool({connectionString:env[n],max:1,connectionTimeoutMillis:10000,query_timeout:20000})]));
 try{
 const result=await runAutonomousSync({env,pool:pools.get("DUMRAUF_DATABASE_URL"),enginePool:pools.get("DUMICH_ENGINE_DATABASE_URL"),schedulerPool:pools.get("DUMICH_CONNECT_SCHEDULER_DATABASE_URL"),notifyPool:pools.get("DUMICH_NOTIFY_DATABASE_URL")});
 console.log(JSON.stringify(result));if(!["success","busy"].includes(result.status))process.exitCode=1;
 }catch{console.error("Autonomous engine unavailable");process.exitCode=1;}
 finally{await Promise.allSettled([...pools.values()].map(p=>p.end()));}
}
