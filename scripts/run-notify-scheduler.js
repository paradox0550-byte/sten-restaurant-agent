import {Pool} from "pg";
import {notificationsEnabled,runConnectedNotifications} from "../src/integrations/connect-notifications.js";
const env=process.env;
if(env.DUMICH_AUTONOMOUS_SYNC_ENABLED==="true"||!notificationsEnabled(env)||env.DUMICH_CONNECT_NOTIFY_WORKER_ENABLED!=="true"||env.DUMICH_DEPLOYMENT_ENV!=="dev"||!env.DUMICH_NOTIFY_DATABASE_URL||env.DUMICH_NOTIFY_DATABASE_URL===env.DUMRAUF_DATABASE_URL||env.DUMICH_NOTIFY_DATABASE_URL===env.DUMICH_CONNECT_SCHEDULER_DATABASE_URL){
 console.error("Notification worker disabled or separate Dev identity unavailable");process.exitCode=1;
}else{
 const pool=new Pool({connectionString:env.DUMICH_NOTIFY_DATABASE_URL,max:1});
 try{const counts=await runConnectedNotifications({pool,env});console.log(JSON.stringify(counts));if(counts.failed||counts.uncertain)process.exitCode=1;}
 catch{console.error("Notification worker unavailable");process.exitCode=1;}
 finally{await pool.end();}
}
