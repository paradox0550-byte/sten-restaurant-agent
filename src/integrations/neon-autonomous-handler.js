// Trust the trigger header ONLY behind Neon Functions' edge, which strips caller-supplied X-Neon-*.
const respond=(body,status=200,extra={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json","cache-control":"no-store",...extra}});
export async function parseSchedule(request,env,now=Date.now()){
 if(new URL(request.url).pathname!=="/tick"||request.method!=="POST")return {status:404};
 if(env.DUMICH_DEPLOYMENT_ENV!=="dev"||env.DUMICH_AUTONOMOUS_SYNC_ENABLED!=="true"||env.DUMICH_NEON_TRIGGER_ENABLED!=="true")return {status:503};
 const id=request.headers.get("x-neon-trigger-invocation-id");
 if(!id||id.length>256)return {status:401};
 if(!env.DUMICH_NEON_DEV_TRIGGER_ID||!env.DUMICH_NEON_DEV_DB_HOST)return {status:503};
 let data;
 try{
  const reader=request.body?.getReader();if(!reader)return {status:400};
  const chunks=[];let total=0;try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>65536){await reader.cancel();return {status:413};}chunks.push(value);}}finally{reader.releaseLock();}
  data=JSON.parse(Buffer.concat(chunks).toString("utf8"));
 }catch{return {status:400};}
 if(data?.version!==1||data.invocation_id!==id||data.trigger?.type!=="schedule"||data.trigger.id!==env.DUMICH_NEON_DEV_TRIGGER_ID||data.trigger.name!=="dumich-autonomous-dev"||typeof data.data?.scheduled_at!=="string")return {status:403};
 const scheduled=Date.parse(data.data.scheduled_at);
 if(!Number.isFinite(scheduled)||scheduled>now+120000)return {status:400};
 // Old delivery retries must not replay a historical reporting period.
 if(now-scheduled>1800000)return {status:200,skip:true};
 return {status:200};
}
export function verifiedDevUrl(value,expectedHost,expectedRole){
 let u;
 try{u=new URL(value);}catch{throw Error("dev_url_invalid");}
 if(!["postgres:","postgresql:"].includes(u.protocol)||!expectedHost||u.hash||
    (u.port&&u.port!=="5432")||u.pathname!=="/neondb")throw Error("dev_database_configuration");
 // Neon issues both direct and pooled URLs for this one Dev compute. Always
 // connect to the configured endpoint, never to an arbitrary host in a URL.
 const direct="ep-royal-mountain-bg0ntrfi.c-9.eu-central-1.aws.neon.tech";
 const pooled="ep-royal-mountain-bg0ntrfi-pooler.c-9.eu-central-1.aws.neon.tech";
 if(expectedHost===pooled&&u.hostname===direct)u.hostname=pooled;
 if(u.hostname!==expectedHost)throw Error("dev_host_mismatch");
 if(u.username!==expectedRole||!u.password)throw Error("dev_identity_mismatch");
 if(u.searchParams.getAll("sslmode").length!==1||
    !["require","verify-full"].includes(u.searchParams.get("sslmode")))throw Error("dev_tls_configuration");
 if([...u.searchParams.keys()].some(k=>!["sslmode","channel_binding"].includes(k))||
    u.searchParams.getAll("channel_binding").length>1)throw Error("dev_url_options");
 return u.href;
}
export async function validateRuntimeRole(pool,expectedRole,group=null){
 const r=(await pool.query("SELECT current_user AS role,current_database() AS db,NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AS restricted FROM pg_roles WHERE rolname=current_user")).rows[0];
 if(r?.role!==expectedRole||r.db!=="neondb"||r.restricted!==true)throw Error("dev_role_configuration");
 if(group){
 const result=(await pool.query("SELECT pg_has_role(current_user,$1,'USAGE') AS permitted",[group])).rows[0];
 if(result?.permitted!==true)throw Error("dev_role_configuration");
 }
}
export function createNeonAutonomousHandler({env=process.env,run,now=Date.now}){
 return async request=>{
 const check=await parseSchedule(request,env,now());
 if(check.status!==200)return respond({status:"rejected"},check.status,check.status===503?{"retry-after":"60"}:{});
 if(check.skip)return respond({status:"stale_ignored"});
 try{
 const r=await run();
 // Detailed counters stay in the restricted DB run log. No tenant or secret in HTTP response.
 if(!["success","busy","partial","failed","uncertain"].includes(r?.status))throw Error("invalid_result");
 // Subsequent ticks and per-job backoff reconcile failures. No blind external replay.
 return respond({status:r.status});
 }catch{return respond({status:"unavailable"},503,{"retry-after":"60"});}
 };
}

/** The delegated sync executor may invoke scoped Connect operations, not read raw vault tables or inherit the app role. */
export async function validateSyncExecutionRole(pool){
 const result=(await pool.query("SELECT current_user='dumich_sync_exec_dev' AND has_function_privilege(current_user,'dumich_connect.worker_manage(text,uuid,jsonb)','EXECUTE') AND NOT has_function_privilege(current_user,'dumich_connect.manage(text,uuid,jsonb)','EXECUTE') AND NOT has_table_privilege(current_user,'dumich_connect.credentials','SELECT') AND NOT pg_has_role(current_user,'dumich_app_dev','USAGE') AND NOT pg_has_role(current_user,'dumich_connect_runtime','USAGE') AND NOT has_function_privilege(current_user,'dumich_connect.engine_lease(text,uuid,text,jsonb)','EXECUTE') AND NOT has_function_privilege(current_user,'dumich_connect.notify_claim()','EXECUTE') AS safe")).rows[0];
 if(result?.safe!==true)throw Error("dev_sync_execution_acl");
}

// Never log raw errors, URLs, query text or trigger payloads.
const startupErrors = new Set([
 "dev_url_invalid","dev_host_mismatch","dev_identity_mismatch","dev_tls_configuration","dev_url_options",
 "dev_database_configuration","dev_role_configuration","dev_sync_execution_acl",
 "separate_dev_identities","engine_disabled","smoke_requires_disabled_providers",
 "28P01","28000","42501","42P01","42883","42703","42702","3D000","53300",
 "ENOTFOUND","ETIMEDOUT","ECONNRESET","ECONNREFUSED","ERR_TLS_CERT_ALTNAME_INVALID",
 "UNABLE_TO_VERIFY_LEAF_SIGNATURE","SELF_SIGNED_CERT_IN_CHAIN"
]);
export function startupReason(error){
 if(startupErrors.has(error?.code))return error.code;
 if(startupErrors.has(error?.message))return error.message;
 return "unknown";
}
