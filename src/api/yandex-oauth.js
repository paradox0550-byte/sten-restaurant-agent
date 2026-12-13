import {createHash,randomBytes,timingSafeEqual} from "node:crypto";

// Provider-specific protocol only. Never authenticates a DUMICH account or grants a tenant role.
// A separate server-owned, explicitly approved identity binding is required before session issuance.
const CALLBACK="https://br-icy-union-bg1psn45-dumraufapi.compute.c-9.eu-central-1.aws.neon.tech/oauth/yandex/callback";
const AUTHORIZE="https://oauth.yandex.ru/authorize";
const TOKEN="https://oauth.yandex.ru/token";
const USERINFO="https://login.yandex.ru/info?format=json";
const nonce=()=>randomBytes(32).toString("base64url");
const digest=s=>createHash("sha256").update(s).digest("base64url");
const validNonce=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{43}$/.test(s);
const fail=code=>Object.assign(new Error(code),{code});
function config(env){
 const id=env.DUMICH_YANDEX_CLIENT_ID,secret=env.DUMICH_YANDEX_CLIENT_SECRET;
 if(env.DUMICH_DEPLOYMENT_ENV!=="dev"||env.DUMICH_YANDEX_REDIRECT_URI!==CALLBACK||typeof id!=="string"||!/^[a-f0-9]{32}$/i.test(id)||typeof secret!=="string"||secret.length<16||secret.length>512)throw fail("yandex_not_configured");
 return {id,secret};
}
function equal(a,b){
 if(typeof a!=="string"||typeof b!=="string")return false;
 const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);
}
export function createYandexAuthorization(env=process.env){
 const {id}=config(env),state=nonce(),verifier=nonce();
 const url=new URL(AUTHORIZE);
 url.search=new URLSearchParams({response_type:"code",client_id:id,redirect_uri:CALLBACK,scope:"login:email login:info",state,code_challenge:digest(verifier),code_challenge_method:"S256"}).toString();
 return Object.freeze({url:url.href,state,verifier,expiresAt:Date.now()+300000});
}
// Stored transaction must be single-use, short-lived, browser-bound and consumed atomically by the caller.
export function validateYandexCallback({state,code,transaction,now=Date.now()}){
 if(!validNonce(state)||!validNonce(transaction?.state)||!equal(state,transaction.state)||!validNonce(transaction?.verifier)||!Number.isFinite(transaction?.expiresAt)||transaction.expiresAt<=now||transaction.expiresAt>now+300000||typeof code!=="string"||code.length<1||code.length>2048||/\s/.test(code))throw fail("yandex_invalid_callback");
 return {code,verifier:transaction.verifier};
}
async function readResponse(res){
 if(!res.ok)throw fail("yandex_upstream_rejected");
 const raw=await res.text();if(Buffer.byteLength(raw,"utf8")>32768)throw fail("yandex_invalid_response");
 try{return JSON.parse(raw)}catch{throw fail("yandex_invalid_response")}
}
export async function exchangeYandexIdentity({env=process.env,code,verifier,fetchImpl=globalThis.fetch}){
 const {id,secret}=config(env);
 if(!validNonce(verifier)||typeof code!=="string"||!code||code.length>2048||/\s/.test(code))throw fail("yandex_invalid_callback");
 const response=await fetchImpl(TOKEN,{method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),headers:{"content-type":"application/x-www-form-urlencoded","accept":"application/json"},body:new URLSearchParams({grant_type:"authorization_code",code,client_id:id,client_secret:secret,code_verifier:verifier,redirect_uri:CALLBACK})});
 const data=await readResponse(response),token=data?.access_token;
 if(typeof token!=="string"||!token||token.length>4096||/\s/.test(token))throw fail("yandex_invalid_response");
 const profile=await readResponse(await fetchImpl(USERINFO,{method:"GET",redirect:"error",signal:AbortSignal.timeout(10000),headers:{authorization:"OAuth "+token,accept:"application/json"}}));
 // The provider's stable subject is the identity key. Email and name are display attributes only.
 if(typeof profile?.id!=="string"||!profile.id||profile.id.length>128||profile.client_id!==id)throw fail("yandex_invalid_identity");
 const email=typeof profile.default_email==="string"&&profile.default_email.length<=254?profile.default_email:null;
 const name=typeof profile.real_name==="string"?profile.real_name.slice(0,200):null;
 return Object.freeze({provider:"yandex",subject:profile.id,email,name});
}
