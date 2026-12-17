import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {handleYandexRuntime,resolveYandexSession} from "../src/api/yandex-runtime.js";
const hash=s=>createHash("sha256").update(s).digest("hex");
const api="https://br-icy-union-bg1psn45-dumraufapi.compute.c-9.eu-central-1.aws.neon.tech";
const app="https://app.dumrauf.online",id="a".repeat(32);
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_YANDEX_ENABLED:"true",DUMICH_YANDEX_CLIENT_ID:id,DUMICH_YANDEX_CLIENT_SECRET:"fixture-not-a-real-client-secret",DUMICH_YANDEX_REDIRECT_URI:api+"/oauth/yandex/callback"};
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{"cache-control":"no-store"}});
const readJson=r=>r.json();
test("browser-bound callback and one-time exchange do not link an unknown identity",async()=>{
 let attempt,exchange,upstream=0;
 const pool={query:async(sql,args)=>{
 if(sql.includes("begin_attempt")){attempt=args;return {rows:[]};}
 if(sql.includes("consume_attempt")){if(!attempt||args[0]!==attempt[0]||args[1]!==attempt[1])return {rows:[]};const a=attempt;attempt=null;return {rows:[{verifier:a[3],redeem_hash:a[2],expires_at:new Date(Date.now()+120000)}]};}
 if(sql.includes("create_exchange")){exchange=args;return {rows:[]};}
 if(sql.includes("redeem")){if(!exchange||args[0]!==exchange[0]||args[1]!==exchange[1])return {rows:[]};exchange=null;return {rows:[{result:{status:"link_required",requestId:"00000000-0000-4000-8000-000000000001"}}]};}
 throw Error("unexpected SQL");
 }};
 const run=request=>handleYandexRuntime({request,pool,env,json,readJson,fetchImpl:async()=>new Response(JSON.stringify(++upstream===1?{access_token:"fixture-provider-token"}:{id:"fixture-user",client_id:id,default_email:"fixture@example.test"}))});
 const proof="A".repeat(43);
 const start=await run(new Request(api+"/oauth/yandex/start?challenge="+hash(proof)));
 assert.equal(start.status,303);const state=new URL(start.headers.get("location")).searchParams.get("state");
 const cookie=start.headers.get("set-cookie").split(";")[0];assert.match(start.headers.get("set-cookie"),/HttpOnly/);
 const callback=api+"/oauth/yandex/callback?code=fixture&state="+state;
 const denied=await run(new Request(callback));assert.match(denied.headers.get("location"),/yandex_error/);assert.equal(upstream,0);
 const ok=await run(new Request(callback,{headers:{cookie}}));assert.equal(upstream,2);assert.ok(!ok.headers.get("location").includes("fixture-provider-token"));
 const ticket=new URLSearchParams(new URL(ok.headers.get("location")).hash.slice(1)).get("yandex_ticket");
 const redeem=(origin,p)=>run(new Request(api+"/oauth/yandex/redeem",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({ticket,proof:p})}));
 assert.equal((await redeem("https://other.example",proof)).status,403);
 assert.equal((await redeem(app,"B".repeat(43))).status,401);
 const d=await (await redeem(app,proof)).json();assert.equal(d.status,"link_required");assert.equal(d.token,undefined);
 assert.equal((await redeem(app,proof)).status,401);
});
test("feature flag disabled and malformed bearer never hit database",async()=>{
 const pool={query:async()=>{throw Error("unexpected database query")}};
 const disabled={...env,DUMICH_YANDEX_ENABLED:"false"};
 assert.equal((await handleYandexRuntime({request:new Request(api+"/oauth/yandex/start"),pool,env:disabled,json,readJson})).status,503);
 assert.equal(await resolveYandexSession({pool,env:disabled,token:"dy1."+"A".repeat(43)}),null);
 assert.equal(await resolveYandexSession({pool,env,token:"wrong"}),null);
});
