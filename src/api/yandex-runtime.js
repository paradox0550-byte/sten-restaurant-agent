import {createHash,randomBytes} from "node:crypto";
import {createYandexAuthorization,validateYandexCallback,exchangeYandexIdentity} from "./yandex-oauth.js";
import {resolveNeonAuthMembership} from "./neon-auth.js";
const APP="https://app.dumrauf.online";
const COOKIE="__Host-dumich_yandex";
const random=()=>randomBytes(32).toString("base64url");
const hash=s=>createHash("sha256").update(s).digest("hex");
const nonce=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{43}$/.test(s);
const hex=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const enabled=e=>e.DUMICH_DEPLOYMENT_ENV==="dev"&&e.DUMICH_YANDEX_ENABLED==="true";
const headers={"cache-control":"no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff"};
const cookie=(v,age)=>COOKIE+"="+v+"; Path=/; Max-Age="+age+"; Secure; HttpOnly; SameSite=Lax";
const redirect=(url,v,age)=>new Response(null,{status:303,headers:{...headers,location:url,"set-cookie":cookie(v,age)}});
const failCallback=()=>redirect(APP+"/#yandex_error=authorization_failed","",0);
export async function resolveYandexSession({pool,env,token}){
 if(!enabled(env)||typeof token!=="string"||!token.startsWith("dy1.")||!nonce(token.slice(4)))return null;
 const r=await pool.query("SELECT dumich_identity.resolve_session($1) AS actor",[hash(token)]);
 return typeof r.rows[0]?.actor==="string"?r.rows[0].actor:null;
}
export async function handleYandexRuntime({request,pool,env,json,readJson,fetchImpl=globalThis.fetch}){
 const u=new URL(request.url),path=u.pathname;
 if(!enabled(env))return json({error:"yandex_disabled"},503);
 try{
 if(path==="/oauth/yandex/start"&&request.method==="GET"){
  const challenge=u.searchParams.get("challenge");
  if(!hex(challenge)||u.searchParams.getAll("challenge").length!==1)return json({error:"invalid_challenge"},400);
  const a=createYandexAuthorization(env),browser=random();
  await pool.query("SELECT dumich_identity.begin_attempt($1,$2,$3,$4)",[hash(a.state),hash(browser),challenge,a.verifier]);
  return redirect(a.url,browser,300);
 }
 if(path==="/oauth/yandex/callback"&&request.method==="GET"){
  const state=u.searchParams.get("state"),code=u.searchParams.get("code");
  const cookies=(request.headers.get("cookie")??"").split(";").map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+"="));
  const browser=cookies.length===1?cookies[0].slice(COOKIE.length+1):null;
  if(!nonce(state)||!nonce(browser)||u.searchParams.getAll("state").length!==1)return failCallback();
  const r=await pool.query("SELECT * FROM dumich_identity.consume_attempt($1,$2)",[hash(state),hash(browser)]);
  const row=r.rows[0];
  if(!row||!hex(row.redeem_hash)||u.searchParams.has("error")||u.searchParams.getAll("code").length!==1)return failCallback();
  const valid=validateYandexCallback({state,code,transaction:{state,verifier:row.verifier,expiresAt:new Date(row.expires_at).getTime()}});
  const identity=await exchangeYandexIdentity({env,...valid,fetchImpl});
  const ticket=random(),subject=hash("yandex:"+env.DUMICH_YANDEX_CLIENT_ID+":"+identity.subject);
  // No provider access/refresh tokens or profile attributes are persisted.
  await pool.query("SELECT dumich_identity.create_exchange($1,$2,$3)",[hash(ticket),row.redeem_hash,subject]);
  return redirect(APP+"/#yandex_ticket="+ticket,"",0);
 }
 if(path==="/oauth/yandex/redeem"&&request.method==="POST"){
  if(request.headers.get("origin")!==APP)return json({error:"forbidden_origin"},403);
  const body=await readJson(request,2048);
  if(!nonce(body?.ticket)||!nonce(body?.proof))return json({error:"invalid_exchange"},400);
  const token="dy1."+random();
  const r=await pool.query("SELECT dumich_identity.redeem($1,$2,$3) AS result",[hash(body.ticket),hash(body.proof),hash(token)]);
  const d=r.rows[0]?.result;
  if(d?.status==="link_required")return json({status:"link_required",requestId:d.requestId});
  if(d?.status!=="authenticated"||!d.authUserId)return json({error:"invalid_exchange"},401);
  const member=await resolveNeonAuthMembership({pool,authUserId:d.authUserId});
  if(!member){await pool.query("SELECT dumich_identity.revoke_session($1)",[hash(token)]);return json({error:"membership_required"},403);}
  return json({status:"authenticated",token,expiresIn:1800});
 }
 if(path==="/oauth/yandex/logout"&&request.method==="POST"){
  if(request.headers.get("origin")!==APP)return json({error:"forbidden_origin"},403);
  const token=(request.headers.get("authorization")??"").match(/^Bearer (dy1\.[A-Za-z0-9_-]{43})$/)?.[1];
  if(!token)return json({error:"unauthorized"},401);
  await pool.query("SELECT dumich_identity.revoke_session($1)",[hash(token)]);
  return json({status:"signed_out"});
 }
 return json({error:"not_found"},404);
 }catch{
  // Do not log OAuth codes, cookies, user identifiers, tokens or upstream bodies.
  if(path==="/oauth/yandex/callback")return failCallback();
  return json({error:"yandex_request_failed"},503);
 }
}
