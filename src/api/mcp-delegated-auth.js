// Separate OAuth resource verifier. No local account is identified by an external sub or email.
// The authorization server implements OAuth 2.1 / PKCE; this resource only verifies access tokens.
import {createHash,createPublicKey,verify} from "node:crypto";
const BUSINESS_READ_SCOPE="dumich.business.read";
const fail=()=>Object.assign(Error("Delegated access token rejected"),{code:"invalid_delegated_token"});
const https=value=>{try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&!u.search&&!u.hash?u:null;}catch{return null;}};
const digest=value=>createHash("sha256").update(value).digest("hex");
export function delegatedConfig(env){
 if(env.DUMICH_MCP_EXTERNAL_ISSUER_ENABLED!=="true"||env.DUMICH_DEPLOYMENT_ENV!=="dev")return null;
 const resource=https(env.DUMICH_MCP_RESOURCE_URL),issuer=https(env.DUMICH_MCP_AUTHORIZATION_SERVER),jwks=https(env.DUMICH_MCP_EXTERNAL_JWKS_URL);
 const client=env.DUMICH_MCP_EXTERNAL_CLIENT_ID;
 if(!resource||resource.pathname!=="/mcp"||!issuer||!jwks||jwks.origin!==issuer.origin||issuer.origin===resource.origin||typeof client!=="string"||!client.trim()||client.length>256||/\s/.test(client))return null;
 return Object.freeze({issuer:env.DUMICH_MCP_AUTHORIZATION_SERVER,resource:resource.href,jwks:jwks.href,client});
}
const jwksCache=new Map();
async function keys(config,fetchImpl,now,kid){
 let entry=jwksCache.get(config.jwks);
 if(entry?.pending)return entry.pending;
 if(entry&&entry.until>now&&(entry.keys.some(k=>k.kid===kid)||now-entry.at<30000))return entry.keys;
 // Refresh unknown keys no more than once per 30 seconds; share concurrent fetches.
 if(!entry&&jwksCache.size>=4)throw fail();
 entry=entry??{keys:[],until:0,at:0};
 if(now-entry.at<30000&&entry.until<=now)throw fail();
 entry.at=now;
 jwksCache.set(config.jwks,entry);
 entry.pending=(async()=>{
  const r=await fetchImpl(config.jwks,{headers:{accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(8000)});
  if(!r.ok||Number(r.headers?.get("content-length"))>65536||!r.body)throw fail();
  const reader=r.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw fail();}chunks.push(value);}}finally{reader.releaseLock();}
  const data=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if(!Array.isArray(data.keys)||data.keys.length<1||data.keys.length>30||data.keys.some(k=>!k||typeof k!=="object"||Array.isArray(k)))throw fail();
  entry.keys=data.keys;entry.until=now+300000;
  return entry.keys;
 })();
 try{return await entry.pending;}finally{delete entry.pending;}
}
const part=value=>JSON.parse(Buffer.from(value,"base64url").toString("utf8"));
export async function verifyDelegatedToken(token,config,{fetchImpl=globalThis.fetch,now=Date.now()}={}){
 if(!config||typeof token!=="string"||!token||token.length>16384)throw fail();
 try{
 const parts=token.split(".");
 if(parts.length!==3||parts.some(p=>!/^[A-Za-z0-9_-]+$/.test(p)))throw fail();
 const [header,payload,signature]=parts,head=part(header),claims=part(payload);
 if(!head||head.alg!=="RS256"||typeof head.kid!=="string"||!head.kid||head.kid.length>128||head.crit!==undefined||head.jku!==undefined||head.x5u!==undefined)throw fail();
 const audiences=Array.isArray(claims.aud)?claims.aud:[claims.aud],t=Math.floor(now/1000);
 const client=claims.azp??claims.client_id;
 if(claims.iss!==config.issuer||!audiences.includes(config.resource)||audiences.includes("dumich-core")||audiences.some(a=>typeof a!=="string")||
 client!==config.client||(claims.azp!==undefined&&claims.client_id!==undefined&&claims.azp!==claims.client_id)||
 typeof claims.sub!=="string"||!claims.sub||claims.sub.length>512||claims.sub.endsWith("@clients")||claims.gty==="client-credentials"||
 !Number.isSafeInteger(claims.iat)||!Number.isSafeInteger(claims.exp)||claims.iat>t+30||claims.exp<=t||claims.exp<=claims.iat||claims.exp-claims.iat>3600||
 (claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>t)))throw fail();
 const scope=typeof claims.scope==="string"?claims.scope.split(/\s+/):[];
 const available=await keys(config,fetchImpl,now,head.kid);
 const matches=available.filter(k=>k.kid===head.kid&&k.kty==="RSA"&&(!k.use||k.use==="sig")&&(!k.alg||k.alg==="RS256")&&(!k.key_ops||Array.isArray(k.key_ops)&&k.key_ops.includes("verify")));
 if(matches.length!==1)throw fail();
 const key=createPublicKey({key:matches[0],format:"jwk"});
 if(key.asymmetricKeyType!=="rsa"||key.asymmetricKeyDetails.modulusLength<2048||!verify("RSA-SHA256",Buffer.from(header+"."+payload),key,Buffer.from(signature,"base64url")))throw fail();
 if(!scope.includes("openid")||!scope.includes(BUSINESS_READ_SCOPE))throw Object.assign(fail(),{code:"insufficient_scope"});
 return Object.freeze({identity:digest(JSON.stringify([config.issuer,config.client,claims.sub])),expiresAt:claims.exp*1000,telegramRead:scope.includes("dumich.telegram.read")});
 }catch(e){if(e.code==="insufficient_scope")throw e;throw fail();}
}

// Managed Neon has fixed OIDC scopes. This profile proves identity only.
// Require explicit access-token typing until an observed provider profile is reviewed.
export const neonRoot = Object.freeze({
 issuer:"https://ep-calm-bonus-bgaq7yss.neonauth.c-9.eu-central-1.aws.neon.tech/neondb/auth",
 resource:"https://br-royal-moon-bgg0di2k-dumraufapi.compute.c-9.eu-central-1.aws.neon.tech/mcp",
 client:"https://chatgpt.com/oauth/client.json",
 get jwks(){return this.issuer+"/.well-known/jwks.json";}
});
// Managed Neon adds its own OIDC UserInfo endpoint when user scopes are present.
// Never accept another resource, a repeated recipient, or UserInfo alone.
function matchesNeonAudience(aud){
 return aud.includes(neonRoot.resource)&&(aud.length===1||
   (aud.length===2&&aud.includes(neonRoot.issuer+"/oauth2/userinfo")));
}
async function signedNeon(token,{fetchImpl=globalThis.fetch,now=Date.now()}={}){
  if(typeof token!=="string"||token.length>16384)throw fail();
  const parts=token.split(".");
  if(parts.length!==3||parts.some(s=>!s||Buffer.from(s,"base64url").toString("base64url")!==s))throw fail();
  const [header,payload,signature]=parts,h=part(header),c=part(payload),t=Math.floor(now/1000);
  if(h.alg!=="EdDSA"||typeof h.kid!=="string"||!h.kid||h.kid.length>128||h.crit!==undefined||h.jku!==undefined||h.x5u!==undefined)throw fail();
  const matches=(await keys(neonRoot,fetchImpl,now,h.kid)).filter(k=>k.kid===h.kid);
  const k=matches[0];
  if(matches.length!==1||k.kty!=="OKP"||k.crv!=="Ed25519"||k.alg!=="EdDSA"||k.d||
   (k.use&&k.use!=="sig")||(k.key_ops&&(!Array.isArray(k.key_ops)||!k.key_ops.includes("verify"))))throw fail();
  if(!verify(null,Buffer.from(header+"."+payload),createPublicKey({key:k,format:"jwk"}),Buffer.from(signature,"base64url")))throw fail();
  return {h,c,t};
}

// Diagnostic only. No raw fields, identifiers, email, fingerprints or token-derived strings.
// Signature and resource are pinned even for the compatibility probe.
export async function probeNeonRoot(token,options){
 try{
  const {h,c,t}=await signedNeon(token,options);
  const aud=[c.aud].flat();
  if(c.iss!==neonRoot.issuer||!matchesNeonAudience(aud)||
   !Number.isSafeInteger(c.iat)||!Number.isSafeInteger(c.exp)||c.exp<=t||c.iat>t+30||c.iat>=c.exp)return null;
  const scopes=new Set(typeof c.scope==="string"?c.scope.split(" "):[]);
  return {verified:true,alg:"EdDSA",type:h.typ==="at+jwt"?"at+jwt":h.typ==="JWT"?"JWT":"other",
   clientIdMatch:c.client_id===neonRoot.client,azpMatch:c.azp===neonRoot.client,
   subjectPresent:typeof c.sub==="string"&&!!c.sub.trim(),ttlSeconds:c.exp-c.iat,
   scopes:["openid","profile","email","offline_access"].filter(s=>scopes.has(s))};
 }catch{return null;}
}

export async function verifyNeonRoot(token,config,options){
 try{
  if(!config||["issuer","resource","client","jwks"].some(k=>config[k]!==neonRoot[k]))throw fail();
  const {h,c,t}=await signedNeon(token,options);
  if(h.typ!=="at+jwt"||Object.keys(h).some(k=>!["kid","typ","alg"].includes(k)))throw fail();
  const aud=[c.aud].flat(),scopes=typeof c.scope==="string"?c.scope.split(" "):[];
  if(c.iss!==config.issuer||!matchesNeonAudience(aud)||
   c.client_id!==config.client||(c.azp!==undefined&&c.azp!==config.client)||
   typeof c.sub!=="string"||!c.sub.trim()||c.sub.length>512||c.sub.endsWith("@clients")||
   c.nonce!==undefined||c.at_hash!==undefined||c.cnf!==undefined||c.gty==="client-credentials"||
   !Number.isSafeInteger(c.iat)||!Number.isSafeInteger(c.exp)||c.iat>t+30||c.exp<=t||c.exp<=c.iat||c.exp-c.iat>3600||
   (c.nbf!==undefined&&(!Number.isSafeInteger(c.nbf)||c.nbf>t))||!scopes.includes("openid")||
   scopes.some(s=>!["openid","profile","email","offline_access"].includes(s)))throw fail();
  return Object.freeze({identity:digest(JSON.stringify([c.iss,c.client_id,c.sub,config.resource])),expiresAt:c.exp*1000});
 }catch{throw fail();}
}
