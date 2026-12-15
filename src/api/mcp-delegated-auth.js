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
async function keys(config,fetchImpl,now){
 const entry=jwksCache.get(config.jwks);
 if(entry&&entry.until>now)return entry.keys;
 const r=await fetchImpl(config.jwks,{headers:{accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(8000)});
 if(!r.ok||Number(r.headers?.get("content-length"))>65536)throw fail();
 const raw=await r.text();if(Buffer.byteLength(raw)>65536)throw fail();
 const data=JSON.parse(raw);
 if(!Array.isArray(data.keys)||data.keys.length<1||data.keys.length>30)throw fail();
 if(jwksCache.size>=4)jwksCache.clear();
 jwksCache.set(config.jwks,{keys:data.keys,until:now+300000});
 return data.keys;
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
 const available=await keys(config,fetchImpl,now);
 const matches=available.filter(k=>k.kid===head.kid&&k.kty==="RSA"&&(!k.use||k.use==="sig")&&(!k.alg||k.alg==="RS256")&&(!k.key_ops||Array.isArray(k.key_ops)&&k.key_ops.includes("verify")));
 if(matches.length!==1)throw fail();
 const key=createPublicKey({key:matches[0],format:"jwk"});
 if(key.asymmetricKeyType!=="rsa"||key.asymmetricKeyDetails.modulusLength<2048||!verify("RSA-SHA256",Buffer.from(header+"."+payload),key,Buffer.from(signature,"base64url")))throw fail();
 if(!scope.includes("openid")||!scope.includes(BUSINESS_READ_SCOPE))throw Object.assign(fail(),{code:"insufficient_scope"});
 return Object.freeze({identity:digest(JSON.stringify([config.issuer,config.client,claims.sub])),expiresAt:claims.exp*1000});
 }catch(e){if(e.code==="insufficient_scope")throw e;throw fail();}
}
