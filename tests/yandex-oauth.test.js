import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createYandexAuthorization,validateYandexCallback,exchangeYandexIdentity} from "../src/api/yandex-oauth.js";
const id="a".repeat(32),env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_YANDEX_CLIENT_ID:id,DUMICH_YANDEX_CLIENT_SECRET:"fixture-only-not-a-real-secret",DUMICH_YANDEX_REDIRECT_URI:"https://br-icy-union-bg1psn45-dumraufapi.compute.c-9.eu-central-1.aws.neon.tech/oauth/yandex/callback"};
test("Yandex authorization is Dev-only, exact redirect, random state and S256",()=>{
 const a=createYandexAuthorization(env),b=createYandexAuthorization(env),u=new URL(a.url);
 assert.equal(u.origin,"https://oauth.yandex.ru");assert.equal(u.searchParams.get("scope"),"login:email login:info");
 assert.equal(u.searchParams.get("code_challenge"),createHash("sha256").update(a.verifier).digest("base64url"));
 assert.notEqual(a.state,b.state);assert.ok(!a.url.includes(env.DUMICH_YANDEX_CLIENT_SECRET));
 assert.throws(()=>createYandexAuthorization({...env,DUMICH_DEPLOYMENT_ENV:"production"}),/not_configured/);
 assert.throws(()=>createYandexAuthorization({...env,DUMICH_YANDEX_REDIRECT_URI:"https://other.example"}),/not_configured/);
 assert.throws(()=>validateYandexCallback({state:b.state,code:"fixture",transaction:a}),/invalid_callback/);
 assert.throws(()=>validateYandexCallback({state:a.state,code:"fixture",transaction:a,now:a.expiresAt}),/invalid_callback/);
 assert.equal(validateYandexCallback({state:a.state,code:"fixture",transaction:a}).verifier,a.verifier);
});
test("only provider-verified subject and minimum profile returned; token stays server-side",async()=>{
 const a=createYandexAuthorization(env),calls=[];
 const mock=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(calls.length===1?{access_token:"fixture-access",refresh_token:"fixture-refresh"}:{id:"user-123",client_id:id,default_email:"fixture@example.test",real_name:"Fixture",sex:"male",default_phone:{number:"unused"}}));};
 const result=await exchangeYandexIdentity({env,code:"fixture-code",verifier:a.verifier,fetchImpl:mock});
 assert.deepEqual(result,{provider:"yandex",subject:"user-123",email:"fixture@example.test",name:"Fixture"});
 assert.equal(calls[0].options.body.get("code_verifier"),a.verifier);
 assert.equal(calls[1].options.headers.authorization,"OAuth fixture-access");
 assert.ok(calls.every(x=>x.options.redirect==="error"));
});
test("foreign client id and upstream failure fail closed",async()=>{
 const a=createYandexAuthorization(env);
 for(const client_id of ["b".repeat(32),undefined]){
 let n=0;await assert.rejects(exchangeYandexIdentity({env,code:"fixture",verifier:a.verifier,fetchImpl:async()=>new Response(JSON.stringify(++n===1?{access_token:"fixture"}:{id:"123",client_id}))}),/invalid_identity/);
 }
 await assert.rejects(exchangeYandexIdentity({env,code:"fixture",verifier:a.verifier,fetchImpl:async()=>new Response("{}",{status:401})}),/upstream_rejected/);
});
