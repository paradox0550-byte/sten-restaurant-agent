import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {createGoogleAuthorization,createGoogleConnect,googleConfig,googleScopes} from "../src/integrations/connect-google.js";
import {vaultFor} from "../src/integrations/connect-runtime.js";
const objectId=randomUUID(),connectionId=randomUUID(),actor={id:"alice",tenantId:"tenant-a",role:"owner"};
const provider="gmail";
const env={DUMICH_CONNECT_GOOGLE_ENABLED:"true",DUMICH_GOOGLE_GMAIL_CLIENT_ID:"fixture.apps.googleusercontent.com",DUMICH_GOOGLE_GMAIL_CLIENT_SECRET:"fixture-secret",DUMICH_GOOGLE_REDIRECT_URI:"https://fixture.example/",DUMICH_CONNECT_ACTIVE_VERSION:"v1",DUMICH_CONNECT_KEYS_JSON:JSON.stringify({v1:randomBytes(32).toString("hex")})};
const response=d=>new Response(JSON.stringify(d),{status:200});
const token=(p=provider)=>({access_token:"fixture-access",refresh_token:"fixture-refresh",scope:googleScopes[p].join(" "),token_type:"Bearer",expires_in:3600});
test("Google authorization uses PKCE S256 and exact least-privilege service scopes",()=>{
 const a=createGoogleAuthorization({provider,config:googleConfig(env,provider)});
 const verifier=randomBytes(48).toString("base64url"),state=randomBytes(32).toString("base64url");
 const u=new URL(a.authorize(state,verifier));
 assert.equal(u.origin,"https://accounts.google.com");
 assert.equal(u.searchParams.get("state"),state);
 assert.equal(u.searchParams.get("scope"),googleScopes.gmail.join(" "));
 assert.equal(u.searchParams.get("code_challenge_method"),"S256");
 assert.equal(u.searchParams.get("code_challenge"),createHash("sha256").update(verifier).digest("base64url"));
 assert.equal(u.searchParams.get("access_type"),"offline");
 assert.ok(!u.href.includes("fixture-secret"));assert.ok(!u.href.includes(verifier));
 assert.throws(()=>googleConfig({...env,DUMICH_GOOGLE_REDIRECT_URI:"http://fixture.example/"},provider),/google_not_configured/);
 assert.throws(()=>googleConfig(env,"google_drive"),/google_not_configured/);
});
test("exchange rejects incomplete or excessive grants, missing refresh token, and checks exact account",async()=>{
 const a=createGoogleAuthorization({provider,config:googleConfig(env,provider),fetchImpl:async(url,options)=>{
  if(url.endsWith("/token"))return response(token());
  if(url.endsWith("/userinfo"))return response({sub:"account1",email:"never-saved@example.test"});
  assert.match(url,/gmail\/v1\/users\/me\/labels/);assert.equal(options.headers.Authorization,"Bearer fixture-access");return response({labels:[{id:"INBOX"}]});
 }});
 const r=await a.exchange("code","verifier");assert.equal(r.subject,"account1");assert.equal(r.refreshToken,"fixture-refresh");
 assert.ok(!JSON.stringify(r).includes("never-saved"));
 await assert.rejects(a.probe("fixture-access","other"),/PERMISSION_UNVERIFIED/);
 for(const bad of [{...token(),scope:"openid"},{...token(),scope:token().scope+" https://www.googleapis.com/auth/gmail.modify"},{...token(),refresh_token:undefined}]){
 const b=createGoogleAuthorization({provider,config:googleConfig(env,provider),fetchImpl:async()=>response(bad)});
 await assert.rejects(b.exchange("code","verifier"),/PERMISSION_UNVERIFIED/);
 }
});
test("Drive and Calendar health request only fixed read endpoints and never return resource contents",async()=>{
 for(const p of ["google_drive","google_calendar"]){
 const calls=[];const a=createGoogleAuthorization({provider:p,config:{clientId:"fixture",clientSecret:"fixture",redirectUri:"https://fixture.example/"},fetchImpl:async(url,options)=>{
 calls.push(url);return response(url.endsWith("/token")?token(p):url.endsWith("/userinfo")?{sub:"account"}:p==="google_drive"?{files:[{id:"secret-file"}]}:{items:[{id:"secret-calendar"}]});
 }});
 const r=await a.exchange("code","verifier");assert.equal(r.subject,"account");assert.equal(calls.length,3);
 assert.match(calls[2],p==="google_drive"?/drive\/v3\/files/:/calendar\/v3\/users\/me\/calendarList/);
 assert.ok(!JSON.stringify(r).includes("secret-file"));assert.ok(!JSON.stringify(r).includes("secret-calendar"));
 }
});
test("flow stores encrypted verifier, consumes state once, stores only encrypted refresh grant",async()=>{
 let pending,complete,consumed=false;const hashes=[];
 const repository={flow:async(op,h,b)=>{hashes.push(h);if(op==="begin"){pending=b;return {ok:true};}if(op==="consume"){if(consumed)throw Error("used");consumed=true;return {...pending,connectionId};}complete=b;return {ok:true,connectionId};}};
 const google=createGoogleConnect({actor,env,repository,connections:{},fetchImpl:async(url)=>response(url.endsWith("/token")?token():url.endsWith("/userinfo")?{sub:"account"}:{labels:[]})});
 const start=await google.begin({objectId,provider,confirm:true});
 const url=new URL(start.authorizationUrl),state=url.searchParams.get("state");
 assert.equal(hashes[0],createHash("sha256").update(state).digest("hex"));
 assert.equal(pending.envelope.keyVersion,"v1");assert.equal(pending.verifier,undefined);
 const done=await google.finish({state,code:"fixture-code"});assert.equal(done.connectionId,connectionId);
 assert.ok(!JSON.stringify(complete).includes("fixture-refresh"));assert.ok(!JSON.stringify(complete).includes("fixture-access"));
 assert.deepEqual(vaultFor(env).open({tenantId:actor.tenantId,objectId,provider,connectionId},complete.envelope),{refreshToken:"fixture-refresh",subject:"account",scopes:googleScopes.gmail.join(" ")});
 await assert.rejects(google.finish({state,code:"fixture-code"}),/used/);
 await assert.rejects(google.begin({objectId,provider,confirm:false}),/invalid_request/);
});
test("refresh checks subject, rotates encrypted refresh token without persisting access token",async()=>{
 const scope={tenantId:actor.tenantId,objectId,provider,connectionId};
 const envelope=vaultFor(env).seal(scope,{refreshToken:"fixture-old",subject:"account",scopes:googleScopes.gmail.join(" ")});
 let check;
 const google=createGoogleConnect({actor,env,repository:{check:async(id,b)=>{check=b;return {ok:true};}},connections:{resolve:async()=>({tenant_id:actor.tenantId,object_id:objectId,provider,connection_id:connectionId,revision:4,external_id:"account",envelope})},fetchImpl:async(url)=>response(url.endsWith("/token")?{...token(),refresh_token:"fixture-rotated"}:url.endsWith("/userinfo")?{sub:"account"}:{labels:[]})});
 await google.check(connectionId,4);
 assert.equal(check.verified,true);assert.equal(check.revision,4);assert.ok(!JSON.stringify(check).includes("fixture-access"));
 assert.equal(vaultFor(env).open(scope,check.envelope).refreshToken,"fixture-rotated");
 await assert.rejects(google.check(connectionId,3),/revision_changed/);
});
