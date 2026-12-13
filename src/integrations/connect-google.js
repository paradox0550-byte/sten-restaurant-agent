import {createHash,randomBytes,randomUUID} from "node:crypto";
import {vaultFor,createConnectRepository,errorCode} from "./connect-runtime.js";
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const clean=(v,n=8192)=>typeof v==="string"&&v.length>0&&v.length<=n&&!/[\x00-\x20\x7f]/.test(v);
const digest=v=>createHash("sha256").update(v).digest("hex");
const challenge=v=>createHash("sha256").update(v).digest("base64url");
export const googleScopes=Object.freeze({
 gmail:Object.freeze(["openid","https://www.googleapis.com/auth/gmail.metadata"]),
 google_drive:Object.freeze(["openid","https://www.googleapis.com/auth/drive.metadata.readonly"]),
 google_calendar:Object.freeze(["openid","https://www.googleapis.com/auth/calendar.calendarlist.readonly","https://www.googleapis.com/auth/calendar.events.readonly"])
});
export const isGoogleProvider=p=>Object.hasOwn(googleScopes,p);
const scopeText=p=>googleScopes[p].join(" ");
export function googleConfig(env,p){
 if(!isGoogleProvider(p))throw fail("invalid_provider");
 if(env.DUMICH_CONNECT_GOOGLE_ENABLED!=="true")throw fail("feature_disabled",503);
 const prefix="DUMICH_GOOGLE_"+({gmail:"GMAIL",google_drive:"DRIVE",google_calendar:"CALENDAR"}[p]);
 const clientId=env[prefix+"_CLIENT_ID"],clientSecret=env[prefix+"_CLIENT_SECRET"];
 let redirect;
 try{redirect=new URL(env.DUMICH_GOOGLE_REDIRECT_URI);}catch{throw fail("google_not_configured",503);}
 if(!clean(clientId,512)||!clientId.endsWith(".apps.googleusercontent.com")||!clean(clientSecret,512)||redirect.protocol!=="https:"||redirect.username||redirect.password||redirect.port||redirect.search||redirect.hash||!redirect.pathname.endsWith("/"))throw fail("google_not_configured",503);
 return {clientId,clientSecret,redirectUri:redirect.href};
}
function validateScopes(p,value){
 if(typeof value!=="string")throw fail("PERMISSION_UNVERIFIED",403);
 const actual=new Set(value.trim().split(/\s+/)),expected=googleScopes[p];
 if(actual.size!==expected.length||!expected.every(s=>actual.has(s)))throw fail("PERMISSION_UNVERIFIED",403);
}
export function createGoogleAuthorization({provider,config,fetchImpl=globalThis.fetch}){
 if(!isGoogleProvider(provider))throw fail("invalid_provider");
 async function call(url,options={}){
  // Every URL below is fixed by this adapter, never supplied by a caller.
  const r=await fetchImpl(url,{...options,redirect:"error",signal:AbortSignal.timeout(12000)});
  if(!r.ok){
   try{await r.body?.cancel();}catch{}
   throw Object.assign(Error("google_upstream"),{upstreamStatus:r.status});
  }
  const reader=r.body?.getReader();if(!reader)throw fail("INVALID_RESPONSE",502);
  const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>262144){await reader.cancel();throw fail("INVALID_RESPONSE",502);}chunks.push(value);}}finally{reader.releaseLock();}
  try{return JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw fail("INVALID_RESPONSE",502);}
 }
 async function token(params){
  const r=await call("https://oauth2.googleapis.com/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,...params}).toString()});
  if(!clean(r?.access_token)||String(r.token_type).toLowerCase()!=="bearer"||!Number.isFinite(r.expires_in)||r.expires_in<=0)throw fail("INVALID_RESPONSE",502);
  return r;
 }
 async function probe(accessToken,expectedSubject=null){
  const headers={Authorization:"Bearer "+accessToken,Accept:"application/json"};
  const who=await call("https://openidconnect.googleapis.com/v1/userinfo",{headers});
  if(!clean(who?.sub,200)||!/^[A-Za-z0-9_-]+$/.test(who.sub)||(expectedSubject!==null&&who.sub!==expectedSubject))throw fail("PERMISSION_UNVERIFIED",403);
  let url,field,permission;
  if(provider==="gmail"){url="https://gmail.googleapis.com/gmail/v1/users/me/labels?fields=labels(id)";field="labels";permission="gmail_metadata_read";}
  else if(provider==="google_drive"){url="https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id)&q=trashed%20%3D%20false";field="files";permission="drive_metadata_read";}
  else{url="https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1&fields=items(id)";field="items";permission="calendar_list_read";}
  const data=await call(url,{headers});
  if(!data||typeof data!=="object"||Array.isArray(data)||(data[field]!==undefined&&!Array.isArray(data[field])))throw fail("INVALID_RESPONSE",502);
  return {subject:who.sub,health:{authorization:"accepted",permission,mapping:"google_subject_verified",scopes:googleScopes[provider],contentAccess:"not_tested"}};
 }
 return Object.freeze({
 authorize(state,verifier){
  const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search=new URLSearchParams({client_id:config.clientId,redirect_uri:config.redirectUri,response_type:"code",scope:scopeText(provider),state,code_challenge:challenge(verifier),code_challenge_method:"S256",access_type:"offline",prompt:"consent select_account",include_granted_scopes:"false"}).toString();
  return url.href;
 },
 async exchange(code,verifier){
  const r=await token({grant_type:"authorization_code",code,code_verifier:verifier,redirect_uri:config.redirectUri});
  validateScopes(provider,r.scope);
  if(!clean(r.refresh_token))throw fail("PERMISSION_UNVERIFIED",403);
  const result=await probe(r.access_token);
  return {...result,refreshToken:r.refresh_token};
 },
 async refresh(refreshToken){
  const r=await token({grant_type:"refresh_token",refresh_token:refreshToken});
  if(r.scope!==undefined)validateScopes(provider,r.scope);
  if(r.refresh_token!==undefined&&!clean(r.refresh_token))throw fail("INVALID_RESPONSE",502);
  return {accessToken:r.access_token,refreshToken:r.refresh_token??refreshToken};
 },
 probe
 });
}
export function createGoogleRepository({pool,actor}){
 if(!actor?.id||!actor.tenantId||!["owner","admin"].includes(actor.role))throw fail("forbidden",403);
 async function tx(sql,params){
  const c=await pool.connect();let discard;
  try{await c.query("BEGIN");await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
   const result=await c.query(sql,params);await c.query("COMMIT");return result.rows[0]?.result;
  }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
 }
 return Object.freeze({
 flow:(op,hash,body={})=>tx("SELECT dumich_connect.google_flow($1,$2,$3::jsonb) AS result",[op,hash,JSON.stringify(body)]),
 check:(id,body)=>tx("SELECT dumich_connect.google_check($1::uuid,$2::jsonb) AS result",[id,JSON.stringify(body)])
 });
}
const credentialScope=(tenantId,objectId,provider,connectionId)=>({tenantId,objectId,provider,connectionId});
export function createGoogleConnect({pool,actor,env,fetchImpl=globalThis.fetch,repository=createGoogleRepository({pool,actor}),connections=createConnectRepository({pool,actor})}){
 const adapter=p=>createGoogleAuthorization({provider:p,config:googleConfig(env,p),fetchImpl});
 return Object.freeze({
 async begin({objectId,provider,confirm}={}){
  if(!uuid(objectId)||!isGoogleProvider(provider)||confirm!==true)throw fail("invalid_request");
  const google=adapter(provider),vault=vaultFor(env),attemptId=randomUUID();
  const state=randomBytes(32).toString("base64url"),verifier=randomBytes(48).toString("base64url");
  const envelope=vault.seal(credentialScope(actor.tenantId,objectId,provider,attemptId),{verifier});
  await repository.flow("begin",digest(state),{objectId,provider,attemptId,envelope});
  return {authorizationUrl:google.authorize(state,verifier),expiresIn:600};
 },
 async finish({state,code}={}){
  if(typeof state!=="string"||! /^[A-Za-z0-9_-]{43}$/.test(state)||!clean(code,4096))throw fail("invalid_request");
  const hash=digest(state),vault=vaultFor(env);
  const q=await repository.flow("consume",hash);
  if(!q||!uuid(q.attemptId)||!uuid(q.objectId)||!uuid(q.connectionId)||!isGoogleProvider(q.provider))throw fail("forbidden",403);
  const {verifier}=vault.open(credentialScope(actor.tenantId,q.objectId,q.provider,q.attemptId),q.envelope);
  if(!clean(verifier,128))throw fail("VAULT_UNAVAILABLE",503);
  const grant=await adapter(q.provider).exchange(code,verifier);
  const envelope=vault.seal(credentialScope(actor.tenantId,q.objectId,q.provider,q.connectionId),{refreshToken:grant.refreshToken,subject:grant.subject,scopes:scopeText(q.provider)});
  return repository.flow("complete",hash,{subject:grant.subject,health:grant.health,envelope});
 },
 async check(id,revision){
  if(!uuid(id)||!Number.isSafeInteger(revision)||revision<1)throw fail("invalid_request");
  const row=await connections.resolve(id,"check");
  if(!row||row.tenant_id!==actor.tenantId||row.connection_id!==id||!isGoogleProvider(row.provider))throw fail("forbidden",403);
  if(Number(row.revision)!==revision)throw fail("revision_changed",409);
  let envelope,result;
  try{
   const scope=credentialScope(actor.tenantId,row.object_id,row.provider,id),vault=vaultFor(env);
   const credentials=vault.open(scope,row.envelope);
   if(credentials.subject!==row.external_id||credentials.scopes!==scopeText(row.provider)||!clean(credentials.refreshToken))throw fail("PERMISSION_UNVERIFIED",403);
   const google=adapter(row.provider),fresh=await google.refresh(credentials.refreshToken);
   if(fresh.refreshToken!==credentials.refreshToken)envelope=vault.seal(scope,{...credentials,refreshToken:fresh.refreshToken});
   const current=await google.probe(fresh.accessToken,credentials.subject);
   result={verified:true,health:current.health};
  }catch(e){result={verified:false,errorCode:e?.upstreamStatus===400?"AUTH_DENIED":errorCode(e),health:{authorization:"not_confirmed",permission:"not_confirmed",mapping:"not_confirmed"}};}
  return repository.check(id,{revision,...result,...(envelope?{envelope}:{})});
 }
 });
}
