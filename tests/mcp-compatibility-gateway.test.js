import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes,generateKeyPairSync,sign} from "node:crypto";
import {verifyDelegatedToken} from "../src/api/mcp-delegated-auth.js";
import {ROOT_RESOURCE,GATEWAY_BACKEND,handleGatewayFront,handleGatewayBackend} from "../src/api/mcp-compatibility-gateway.js";
const key=randomBytes(32).toString("base64"),now=Date.now(),token="fixture.payload.signature";
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_MCP_GATEWAY_FRONT_ENABLED:"true",DUMICH_MCP_GATEWAY_BACKEND_ENABLED:"true",DUMICH_MCP_GATEWAY_CLIENT_ID:"fixture-client",DUMICH_MCP_GATEWAY_SHARED_KEY:key,DUMICH_MCP_BUSINESS_READ_ENABLED:"false"};
const req=(over={})=>new Request(ROOT_RESOURCE,{method:"POST",headers:{authorization:"Bearer "+token,...over.headers},body:over.body??JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})});
const verifyToken=async(t,c)=>{assert.equal(t,token);assert.equal(c.resource,ROOT_RESOURCE);assert.equal(c.client,"fixture-client");return {identity:"a".repeat(64)}};
test("gateway disabled by default and metadata identifies exact legacy public resource, not independent Dev",async()=>{
 assert.equal(await handleGatewayFront({request:req(),env:{}}),null);
 const r=await handleGatewayFront({request:new Request(new URL(ROOT_RESOURCE).origin+"/.well-known/oauth-protected-resource/mcp"),env});
 const d=await r.json();assert.equal(d.resource,ROOT_RESOURCE);assert.equal(d.authorization_servers[0],"https://dev-6a437yq7qgocmjgs.us.auth0.com/");
 assert.ok(!d.scopes_supported.includes("dumich.telegram.read"));
 assert.equal((await handleGatewayBackend({request:new Request(GATEWAY_BACKEND),env:{}})).status,404);
});
test("invalid issuer/audience or missing bearer never reaches backend",async()=>{
 for(const r of [req({headers:{authorization:""}}),req()]){
  const out=await handleGatewayFront({request:r,env,verifyToken:async()=>{throw Error("invalid token")},fetchImpl:async()=>assert.fail("forwarded invalid token")});
  assert.equal(out.status,401);
 }
});
test("root-to-Dev fixed signed transport keeps native dispatcher and business flags",async()=>{
 let forwarded;const result=await handleGatewayFront({request:req({headers:{"x-tenant-id":"foreign","x-dumich-gw-signature":"forged"}}),env,verifyToken,now,fetchImpl:async(url,o)=>{
  assert.equal(url,GATEWAY_BACKEND);assert.equal(o.redirect,"error");assert.equal(o.headers["x-tenant-id"],undefined);forwarded=o;
  return handleGatewayBackend({request:new Request(url,o),env,now,dispatch:async({request,env})=>{
   assert.equal(request.url,ROOT_RESOURCE);assert.equal(request.headers.get("authorization"),"Bearer "+token);assert.equal(request.headers.get("x-tenant-id"),null);
   assert.equal(env.DUMICH_MCP_RESOURCE_URL,ROOT_RESOURCE);assert.equal(env.DUMICH_MCP_BUSINESS_READ_ENABLED,"false");return new Response(JSON.stringify({fixture:true}),{headers:{"set-cookie":"not-forwarded"}});
  }});
 }});
 assert.equal(result.status,200);assert.equal(result.headers.get("set-cookie"),null);
 for(const patch of [{body:Buffer.from('{"jsonrpc":"2.0","method":"ping"}')},{headers:{...forwarded.headers,authorization:"Bearer other.payload.signature"}},{headers:{...forwarded.headers,"x-dumich-gw-time":"1000000000"}}]){
  const denied=await handleGatewayBackend({request:new Request(GATEWAY_BACKEND,{...forwarded,...patch}),env,now,dispatch:async()=>assert.fail("tampered")});assert.equal(denied.status,401);
 }
});
test("reject arbitrary RPC, oversize body and non-fixed backend URL",async()=>{
 const run=body=>handleGatewayFront({request:req({body}),env,verifyToken,fetchImpl:async()=>assert.fail("unexpected fetch")});
 assert.equal((await run('{"jsonrpc":"2.0","method":"resources/read"}')).status,400);
 assert.equal((await run('{"jsonrpc":"2.0","method":"tools/call","params":{"name":"dumich_task_create_approved"}}')).status,400);
 assert.equal((await run("x".repeat(16385))).status,413);
 assert.equal(await handleGatewayBackend({request:new Request(GATEWAY_BACKEND+"?target=other"),env}),null);
});

test("real signed JWT verifies old canonical audience only with exact Auth0 issuer, client and scope",async()=>{
 const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
 const kid="compat-fixture",issuer="https://dev-6a437yq7qgocmjgs.us.auth0.com/",jwks={keys:[{...publicKey.export({format:"jwk"}),kid,alg:"RS256",use:"sig"}]},seconds=Math.floor(now/1000);
 const enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const make=over=>{const h=enc({alg:"RS256",kid})+"."+enc({iss:issuer,sub:"fixture-user",aud:ROOT_RESOURCE,azp:"fixture-client",iat:seconds,exp:seconds+600,scope:"openid dumich.business.read",...over});return h+"."+sign("RSA-SHA256",Buffer.from(h),privateKey).toString("base64url");};
 const verifyToken=(token,config)=>verifyDelegatedToken(token,config,{now,fetchImpl:async()=>new Response(JSON.stringify(jwks))});
 for(const bad of [{iss:"https://neon.example/"},{aud:GATEWAY_BACKEND.replace("/internal/mcp-compatibility","/mcp")},{azp:"other-client"},{scope:"openid email"},{exp:seconds-1}]){
  const r=await handleGatewayFront({request:req({headers:{authorization:"Bearer "+make(bad)}}),env,verifyToken,now,fetchImpl:async()=>assert.fail("forwarded foreign token")});
  assert.equal(r.status,401);
 }
 const r=await handleGatewayFront({request:req({headers:{authorization:"Bearer "+make({})}}),env,verifyToken,now,fetchImpl:async()=>new Response("{}")});
 assert.equal(r.status,200);
});
