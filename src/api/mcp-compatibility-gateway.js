// Staged, opt-in gateway. Both components serve ONE canonical MCP resource.
// Never forward an unverified legacy token or a token issued for the independent Dev /mcp.
// No generic proxy, root database access, tenant headers, service bearer or redirects.
import {createHmac,createHash,randomBytes,timingSafeEqual} from "node:crypto";
import {verifyDelegatedToken,neonRoot,verifyNeonRoot,probeNeonRoot} from "./mcp-delegated-auth.js";
import {handleDelegatedMcp} from "./mcp-delegated-link.js";
export const ROOT_RESOURCE=neonRoot.resource;
export const GATEWAY_BACKEND="https://br-icy-union-bg1psn45-dumraufapi.compute.c-9.eu-central-1.aws.neon.tech/internal/mcp-compatibility";
const ISSUER="https://dev-6a437yq7qgocmjgs.us.auth0.com/",JWKS=ISSUER+".well-known/jwks.json";
const MAX=16384;
const json=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json","cache-control":"no-store",...headers}});
const digest=v=>createHash("sha256").update(v).digest("hex");
const metadata=new URL(ROOT_RESOURCE).origin+"/.well-known/oauth-protected-resource/mcp";
const challenge=neon=>json({error:"invalid_token"},401,{"www-authenticate":'Bearer resource_metadata="'+metadata+'", scope="'+(neon?"openid":"openid dumich.business.read")+'"'});
const validClient=v=>typeof v==="string"&&v.length>0&&v.length<=256&&!/\s/.test(v);
function settings(env){
 const client=env.DUMICH_MCP_GATEWAY_CLIENT_ID,encoded=env.DUMICH_MCP_GATEWAY_SHARED_KEY;
 if(!validClient(client)||typeof encoded!=="string"||!/^[A-Za-z0-9+/]{43}=$/.test(encoded))return null;
 const key=Buffer.from(encoded,"base64");if(key.length!==32||key.toString("base64")!==encoded)return null;
 if(env.DUMICH_MCP_GATEWAY_PROFILE==="neon"){
  if(client!==neonRoot.client)return null;
  return {key,auth:neonRoot,neon:true};
 }
 if(env.DUMICH_MCP_GATEWAY_PROFILE!=="auth0")return null;
 return {key,auth:{issuer:ISSUER,resource:ROOT_RESOURCE,jwks:JWKS,client}};
}
function bearer(r){const t=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(r.headers.get("authorization")??"")?.[1];return t&&t.length<=MAX?t:null;}
async function body(r){
 if(Number(r.headers.get("content-length"))>MAX||!r.body)throw Error("invalid body");
 const reader=r.body.getReader(),chunks=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>MAX){await reader.cancel();throw Error("invalid body");}chunks.push(value);}}finally{reader.releaseLock();}
 return Buffer.concat(chunks);
}
// Fixed audited allowlist: future tools, even if named dumich_*, need a separate review.
const allowedTools=new Set(["dumich_link_account","dumich_list_integrations","dumich_health","dumich_database_health","dumich_version","dumich_capabilities","dumich_integration_status","dumich_remarked_analytics","dumich_business_list","dumich_business_profile","dumich_finance","dumich_operations","dumich_people","dumich_guests","dumich_marketing","dumich_audits","dumich_communications","dumich_tasks","dumich_daily_report","dumich_telegram_issues","dumich_documents","dumich_integrations","dumich_business_audit","dumich_task_responses","dumich_prepare_telegram_task","dumich_create_task","dumich_update_task","dumich_calendar_sync"]);
function messageAllowed(raw){
 try{const j=JSON.parse(raw.toString("utf8"));return !!j&&!Array.isArray(j)&&j.jsonrpc==="2.0"&&["initialize","ping","tools/list","tools/call","notifications/initialized"].includes(j.method)&&
 (j.method!=="tools/call"||allowedTools.has(j.params?.name));}catch{return false;}
}
const signature=(key,ts,nonce,token,raw)=>createHmac("sha256",key).update(JSON.stringify(["dumich.mcp.compat.v1",ROOT_RESOURCE,GATEWAY_BACKEND,"POST",ts,nonce,digest(token),digest(raw)])).digest("hex");
const equal=(a,b)=>typeof a==="string"&&/^[0-9a-f]{64}$/.test(a)&&timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));
// Root wrapper must call this only after an explicit owner-approved issuer cutover.
// Disabled returns null so the existing root handler stays untouched.
export async function handleGatewayFront({request,env,fetchImpl=globalThis.fetch,verifyToken,now=Date.now()}){
 if(env.DUMICH_MCP_GATEWAY_FRONT_ENABLED!=="true"){
  if(env.DUMICH_MCP_GATEWAY_PROBE_ENABLED==="true"&&request.url===ROOT_RESOURCE&&request.method==="POST"){
   const profile=await probeNeonRoot(bearer(request),{fetchImpl,now});
   if(profile)console.info("[DUMICH_OAUTH_PROFILE]",JSON.stringify(profile));
  }
  return null;
 }
 const u=new URL(request.url),root=new URL(ROOT_RESOURCE);
 if(u.origin!==root.origin||!["/mcp","/.well-known/oauth-protected-resource","/.well-known/oauth-protected-resource/mcp"].includes(u.pathname))return null;
 if(u.search||u.hash)return json({error:"invalid_request"},400);
 const s=settings(env);if(!s)return json({error:"gateway_unavailable"},503);
 if(u.pathname!=="/mcp"){
  if(request.method!=="GET")return json({error:"method_not_allowed"},405,{allow:"GET"});
  return json({resource:ROOT_RESOURCE,authorization_servers:[s.auth.issuer],bearer_methods_supported:["header"],scopes_supported:s.neon?["openid","email","offline_access"]:["openid","dumich.business.read",...(env.DUMICH_MCP_GATEWAY_TELEGRAM_SCOPE_READY==="true"?["dumich.telegram.read"]:[])]});
 }
 const token=bearer(request);if(!token)return challenge(s.neon);
 try{await (verifyToken??(s.neon?verifyNeonRoot:verifyDelegatedToken))(token,s.auth);}catch{return challenge(s.neon);}
 if(request.method!=="POST")return json({error:"method_not_allowed"},405,{allow:"POST"});
 let raw;try{raw=await body(request);}catch{return json({error:"body_too_large"},413);}
 if(!messageAllowed(raw))return json({error:"invalid_request"},400);
 const ts=String(Math.floor(now/1000)),nonce=randomBytes(16).toString("hex");
 try{
  const r=await fetchImpl(GATEWAY_BACKEND,{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json","x-dumich-gw-time":ts,"x-dumich-gw-nonce":nonce,"x-dumich-gw-signature":signature(s.key,ts,nonce,token,raw)},body:raw,redirect:"error",signal:AbortSignal.timeout(25000)});
  if(r.status===401)return challenge(s.neon);
  if(![200,202,400,403,405,413,429,503].includes(r.status))return json({error:"gateway_unavailable"},503);
  // No upstream cookies, redirects or arbitrary headers are propagated.
  return new Response(r.body,{status:r.status,headers:{"cache-control":"no-store","content-type":"application/json"}});
 }catch{return json({error:"gateway_unavailable"},503);}
}
// Backend is a private implementation route for the root resource, never an alias
// accepting root tokens on Dev's independent /mcp. Token validation + pairing + ACL
// remain in the native dispatcher. HMAC protects the exact request body and bearer.
export async function handleGatewayBackend({request,pool,env,clock=()=>new Date().toISOString(),now=Date.now(),dispatch=handleDelegatedMcp}){
 const u=new URL(request.url);if(u.href!==GATEWAY_BACKEND)return null;
 if(env.DUMICH_DEPLOYMENT_ENV!=="dev"||env.DUMICH_MCP_GATEWAY_BACKEND_ENABLED!=="true")return json({error:"not_found"},404);
 const s=settings(env);if(!s)return json({error:"gateway_unavailable"},503);
 if(request.method!=="POST")return json({error:"method_not_allowed"},405,{allow:"POST"});
 const token=bearer(request),ts=request.headers.get("x-dumich-gw-time")??"",nonce=request.headers.get("x-dumich-gw-nonce")??"";
 if(!token||!/^[0-9]{10}$/.test(ts)||Math.abs(Math.floor(now/1000)-Number(ts))>30||!/^[0-9a-f]{32}$/.test(nonce))return json({error:"gateway_denied"},401);
 let raw;try{raw=await body(request);}catch{return json({error:"body_too_large"},413);}
 if(!equal(request.headers.get("x-dumich-gw-signature"),signature(s.key,ts,nonce,token,raw))||!messageAllowed(raw))return json({error:"gateway_denied"},401);
 try{
  const result=await pool.query("SELECT dumich_business.consume_gateway_nonce($1,$2::bigint) AS consumed",[nonce,ts]);
  if(result.rows[0]?.consumed!==true)return json({error:"gateway_denied"},401);
 }catch{return json({error:"gateway_unavailable"},503);}
 // Only server-derived canonical resource configuration. Independent Dev profile remains unchanged.
 const canonicalEnv={...env,DUMICH_MCP_RESOURCE_URL:ROOT_RESOURCE,DUMICH_MCP_AUTHORIZATION_SERVER:s.auth.issuer,DUMICH_MCP_EXTERNAL_JWKS_URL:s.auth.jwks,DUMICH_MCP_EXTERNAL_CLIENT_ID:s.auth.client};
 return dispatch({request:new Request(ROOT_RESOURCE,{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:raw}),pool,env:canonicalEnv,clock,...(s.neon?{localConsent:true,verifyToken:verifyNeonRoot}:{})});
}
