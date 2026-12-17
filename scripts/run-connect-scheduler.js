// Server-side entrypoint, no user credentials in command line or logs.
// Requires two separately provisioned DB identities in an approved DEV environment.
import {Pool} from "pg";
import {runConnectScheduler} from "../src/integrations/connect-runtime.js";
if(process.env.DUMICH_AUTONOMOUS_SYNC_ENABLED==="true"||process.env.DUMICH_CONNECT_ENABLED!=="true"||process.env.DUMICH_CONNECT_SCHEDULER_ENABLED!=="true"||process.env.DUMICH_DEPLOYMENT_ENV!=="dev"||!process.env.DUMRAUF_DATABASE_URL||!process.env.DUMICH_CONNECT_SCHEDULER_DATABASE_URL||process.env.DUMRAUF_DATABASE_URL===process.env.DUMICH_CONNECT_SCHEDULER_DATABASE_URL){
 console.error("Connect scheduler disabled or dedicated dev identities unavailable");process.exitCode=1;
}else{
 const pool=new Pool({connectionString:process.env.DUMRAUF_DATABASE_URL,max:2});
 const schedulerPool=new Pool({connectionString:process.env.DUMICH_CONNECT_SCHEDULER_DATABASE_URL,max:1});
 try{const counts=await runConnectScheduler({pool,schedulerPool});console.log(JSON.stringify(counts));if(counts.error)process.exitCode=1;}
 catch{console.error("Connect scheduler unavailable");process.exitCode=1;}
 finally{await Promise.all([pool.end(),schedulerPool.end()]);}
}
