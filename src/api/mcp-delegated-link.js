import {createHash,randomBytes} from "node:crypto";
import {delegatedConfig,verifyDelegatedToken} from "./mcp-delegated-auth.js";
import {handleDumichMcp,diagnostics} from "./dumich-mcp-handler.js";
import {createTenantScopedPool} from "../runtime/tenant-scoped-pool.js";
import {PostgresAuditSink} from "../runtime/postgres-audit.js";
import {BUSINESS_READ_SCOPE} from "./dumich-mcp-business.js";
const owner=a=>a?.id&&a.tenantId&&["owner","admin"].includes(a.role);
const codeHash=c=>createHash("sha256").update(c).digest("hex");
const digest=s=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
const validCode=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{43}$/.test(s);
const json=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers}});
const enabled=env=>env.DUMICH_DEPLOYMENT_ENV==="dev"&&env.DUMICH_MCP_ACCESS_ENABLED==="true"&&env.DUMICH_MCP_EXTERNAL_ISSUER_ENABLED==="true"&&env.DUMICH_ORGANIZATION_ENABLED==="true";
async function tx(pool,actor,fn,params,readonly=false){
 const c=await pool.connect();let discard;
 try{
 await c.query(readonly?"BEGIN READ ONLY":"BEGIN");
 // Clear all pairing selectors and local identity on every connection lease.
 await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true),set_config('app.mcp_pair_digest','',true),set_config('app.mcp_identity_digest','',true)",[actor?.tenantId??"",actor?.id??""]);
 const q=await c.query(fn,params);await c.query("COMMIT");return q.rows[0]?.result??null;
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
}
const status=(pool,actor)=>tx(pool,actor,"SELECT dumich_business.mcp_link_admin($1,$2) AS result",["status",null]);
const resolve=(pool,identity,local)=>tx(pool,null,local?"SELECT dumich_business.mcp_consent_resolve($1) AS result":"SELECT dumich_business.mcp_link_resolve($1) AS result",[identity],true);
export async function handleMcpLinkAdmin({request,pool,actor,env,json:reply,readJson}){
 if(env.DUMICH_DEPLOYMENT_ENV!=="dev"||env.DUMICH_MCP_ACCESS_ENABLED!=="true"||!owner(actor))return reply({error:"forbidden"},403);
 const localConsent=env.DUMICH_MCP_GATEWAY_PROFILE==="neon"&&env.DUMICH_MCP_GATEWAY_BACKEND_ENABLED==="true";
 const configured=enabled(env)&&!!delegatedConfig(env);
 try{
 if(request.method==="GET")return reply({configured,localConsent,link:localConsent?await tx(pool,actor,"SELECT dumich_business.mcp_consent($1,NULL,NULL,NULL) AS result",["status"]):await status(pool,actor)});
 if(request.method!=="POST")return reply({error:"method_not_allowed"},405);
 const b=await readJson(request,4096);
 if(!b||Array.isArray(b)||Object.keys(b).some(k=>!["op","confirm","fingerprint",...(localConsent&&b.op==="confirm"?["businessRead","telegramRead"]:[])].includes(k))||b.confirm!==true||!["issue","confirm","revoke"].includes(b.op)|| (b.op==="confirm"?!digest(b.fingerprint):b.fingerprint!==undefined))return reply({error:"invalid_pairing"},400);
 if(localConsent&&b.op==="confirm"&&(b.businessRead!==true||typeof b.telegramRead!=="boolean"))return reply({error:"explicit_consent_required"},400);
 if(b.op!=="revoke"&&!configured)return reply({error:"delegated_provider_not_configured"},503);
 const code=b.op==="issue"?randomBytes(32).toString("base64url"):null;
 const link=localConsent&&b.op==="confirm"?await tx(pool,actor,"SELECT dumich_business.mcp_consent($1,$2,$3,$4) AS result",[b.op,b.fingerprint,b.businessRead,b.telegramRead]):await tx(pool,actor,"SELECT dumich_business.mcp_link_admin($1,$2) AS result",[b.op,code?codeHash(code):b.op==="confirm"?b.fingerprint:null]);
 return reply({configured,localConsent,link,...(code?{code,expiresIn:600}:{})});
 }catch(e){return reply({error:e.code==="42501"?"forbidden":e.code==="40001"?"link_changed":"link_unavailable"},e.code==="42501"?403:e.code==="40001"?409:503);}
}
const linkTool={name:"dumich_link_account",description:"Связать авторизованный ChatGPT с вашим аккаунтом DUMICH. Код создаётся в Настройках DUMICH; после вызова требуется сравнить отпечаток и подтвердить связь в кабинете. Этот инструмент не читает данные.",inputSchema:{type:"object",properties:{code:{type:"string",pattern:"^[A-Za-z0-9_-]{43}$"}},required:["code"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},securitySchemes:[{type:"oauth2",scopes:["openid",BUSINESS_READ_SCOPE]}],_meta:{securitySchemes:[{type:"oauth2",scopes:["openid",BUSINESS_READ_SCOPE]}]}};
const rpc=(id,result)=>json({jsonrpc:"2.0",id,result});
const err=(id,code,message)=>json({jsonrpc:"2.0",id,error:{code,message}});
export async function handleDelegatedMcp({request,pool,env,clock,localConsent=false,verifyToken=verifyDelegatedToken}){
 const config=delegatedConfig(env);
 if(!enabled(env)||!config)return json({error:"delegated_provider_not_configured"},503);
 const url=new URL(request.url);
 if(url.origin!==new URL(config.resource).origin||url.pathname.replace(/\/+$/,"")!=="/mcp")return json({error:"invalid_resource"},401);
 let identity;
 try{
 const bearer=/^Bearer (\S+)$/.exec(request.headers.get("authorization")??"")?.[1];
 identity=await verifyToken(bearer,config);
 if(!digest(identity?.identity)||!Number.isFinite(identity.expiresAt)||identity.expiresAt<=Date.now())throw Error("expired");
 }catch(e){return json({error:e.code==="insufficient_scope"?"insufficient_scope":"invalid_token"},401,e.code==="insufficient_scope"?{"x-dumich-insufficient-scope":"1"}:{});}
 try{
 const actor=await resolve(pool,identity.identity,localConsent);
 if(owner(actor)){
  const tenantPool=createTenantScopedPool({pool,getTenantId:()=>actor.tenantId});
  const audit=new PostgresAuditSink({pool:tenantPool});
  const businessAuthorized=!localConsent||actor.businessRead===true;
  const telegramAuthorized=localConsent?actor.telegramRead===true:identity.telegramRead===true;
  const stillLinked=async()=>{if(identity.expiresAt<=Date.now())return false;const a=await resolve(pool,identity.identity,localConsent);return a?.id===actor.id&&a?.tenantId===actor.tenantId&&a?.role===actor.role&&(!localConsent||(a.businessRead===true&&(!telegramAuthorized||a.telegramRead===true)))&&identity.expiresAt>Date.now();};
  return handleDumichMcp({request,tenantId:actor.tenantId,actorId:actor.id,role:actor.role,businessAuthorized,telegramAuthorized,localConsent,env,pool:tenantPool,rawPool:pool,audit,clock,stillLinked});
 }
 if(request.method!=="POST")return new Response(null,{status:405,headers:{allow:"POST","cache-control":"no-store"}});
 if(Number(request.headers.get("content-length"))>4096)return json({error:"body_too_large"},413);
 const raw=await request.text();if(Buffer.byteLength(raw)>4096)return json({error:"body_too_large"},413);
 let message;try{message=JSON.parse(raw);}catch{return err(null,-32700,"Invalid JSON");}
 if(!message||message.jsonrpc!=="2.0"||typeof message.method!=="string")return err(message?.id??null,-32600,"Invalid Request");
 const id=message.id??null;
 if(message.method.startsWith("notifications/"))return new Response(null,{status:202});
 if(message.method==="initialize")return rpc(id,{protocolVersion:"2025-03-26",capabilities:{tools:{listChanged:false}},serverInfo:{name:"dumich-ai",version:"2.0.0"},instructions:"Сначала свяжите аккаунты в Настройки → Доступ ChatGPT. Получите одноразовый код в кабинете, вызовите dumich_link_account и подтвердите совпадающий отпечаток в DUMICH. Затем обновите инструменты. Не передавайте пароль или токен."});
 if(message.method==="ping")return rpc(id,{});
 const securitySchemes=[{type:"oauth2",scopes:["openid"]}];
 const visible=localConsent?[linkTool,...diagnostics.filter(t=>t.name!=="dumich_list_integrations")].map(t=>({...t,securitySchemes,_meta:{securitySchemes}})):[linkTool];
 if(message.method==="tools/list")return rpc(id,{tools:visible});
 // Before pairing, retain only the installed client's non-business diagnostics.
 if(localConsent&&message.method==="tools/call"){
  const name=message.params?.name;
  const reply=value=>rpc(id,{content:[{type:"text",text:JSON.stringify(value)}],isError:false});
  if(name==="dumich_version")return reply({protocolVersion:"2025-03-26",serverVersion:"2.0.0"});
  if(name==="dumich_capabilities")return reply({tools:visible.map(t=>t.name)});
  if(name==="dumich_health")return reply({mcp:"available",upstreamVerified:false});
  if(name==="dumich_integration_status")return reply({account:"link_required"});
  // resolve() has already performed an authenticated database round trip.
  if(name==="dumich_database_health")return reply({database:"available"});
 }
 if(message.method!=="tools/call"||message.params?.name!==linkTool.name)return err(id,-32602,"Link account before accessing business data");
 const args=message.params.arguments;
 if(!args||Array.isArray(args)||Object.keys(args).length!==1||!validCode(args.code))return err(id,-32602,"Use the one-time pairing code from DUMICH");
 if(identity.expiresAt<=Date.now())return json({error:"invalid_token"},401);
 try{
 const r=await tx(pool,null,"SELECT dumich_business.mcp_link_claim($1,$2) AS result",[codeHash(args.code),identity.identity]);
 return rpc(id,{content:[{type:"text",text:JSON.stringify({state:r.state,fingerprint:r.fingerprint,message:"Сравните отпечаток в настройках DUMICH и подтвердите. Данные ещё недоступны.",openInDumich:"https://app.dumrauf.online/settings"})}],isError:false});
 }catch{return rpc(id,{content:[{type:"text",text:"Код недействителен, использован или истёк. Создайте новый код в DUMICH."}],isError:true});}
 }catch{return json({error:"link_unavailable"},503);}
}
