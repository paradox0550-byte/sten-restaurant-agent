import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign,createHash} from "node:crypto";
import {delegatedConfig,verifyDelegatedToken} from "../src/api/mcp-delegated-auth.js";
import {handleDelegatedMcp,handleMcpLinkAdmin} from "../src/api/mcp-delegated-link.js";
import {createMcpOAuthResource} from "../src/api/mcp-oauth-resource.js";
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_MCP_EXTERNAL_ISSUER_ENABLED:"true",DUMICH_MCP_ACCESS_ENABLED:"true",DUMICH_ORGANIZATION_ENABLED:"true",DUMICH_MCP_BUSINESS_READ_ENABLED:"true",DUMICH_MCP_RESOURCE_URL:"https://api.example.test/mcp",DUMICH_MCP_AUTHORIZATION_SERVER:"https://issuer.example.test/",DUMICH_MCP_EXTERNAL_JWKS_URL:"https://issuer.example.test/.well-known/jwks.json",DUMICH_MCP_EXTERNAL_CLIENT_ID:"fixture-client"};
const config=delegatedConfig(env),now=Date.now(),t=Math.floor(now/1000);
const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const jwk={...publicKey.export({format:"jwk"}),kid:"fixture",alg:"RS256",use:"sig"};
const enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
const make=(over={},header={})=>{const message=enc({alg:"RS256",kid:"fixture",...header})+"."+enc({iss:config.issuer,sub:"fixture-user",aud:config.resource,azp:config.client,iat:t,exp:t+600,scope:"openid dumich.business.read",...over});return message+"."+sign("RSA-SHA256",Buffer.from(message),privateKey).toString("base64url");};
const fetchImpl=async(url,options)=>{assert.equal(url,config.jwks);assert.equal(options.redirect,"error");return new Response(JSON.stringify({keys:[jwk]}));};
test("external OAuth verification pins issuer, audience, client, signature, time and distinct scope",async()=>{
 assert.ok(config);
 assert.equal(delegatedConfig({...env,DUMICH_DEPLOYMENT_ENV:"production"}),null);
 assert.equal(delegatedConfig({...env,DUMICH_MCP_EXTERNAL_JWKS_URL:"https://evil.example/jwks"}),null);
 const r=await verifyDelegatedToken(make(),config,{fetchImpl,now});
 assert.equal(r.identity,createHash("sha256").update(JSON.stringify([config.issuer,config.client,"fixture-user"])).digest("hex"));
 for(const bad of [{iss:"https://foreign.example/"},{aud:"dumich-core"},{aud:[config.resource,"dumich-core"]},{azp:"wrong"},{client_id:"wrong"},{iat:t+100},{exp:t-1},{exp:t+3601},{sub:"fixture-client@clients"},{gty:"client-credentials"}])await assert.rejects(verifyDelegatedToken(make(bad),config,{fetchImpl,now}));
 await assert.rejects(verifyDelegatedToken(make({scope:"openid profile"}),config,{fetchImpl,now}),e=>e.code==="insufficient_scope");
 await assert.rejects(verifyDelegatedToken(make({}, {alg:"none"}),config,{fetchImpl,now}));
 const jwt=make().split(".");jwt[2]=Buffer.alloc(256).toString("base64url");await assert.rejects(verifyDelegatedToken(jwt.join("."),config,{fetchImpl,now}));
 assert.notEqual((await verifyDelegatedToken(make({sub:"other-user"}),config,{fetchImpl,now})).identity,r.identity);
});
const identity={identity:"a".repeat(64),expiresAt:Date.now()+600000};
const token=async()=>identity;
const request=(method,params={})=>new Request(config.resource,{method:"POST",headers:{authorization:"Bearer fixture"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
function fixturePool({actor=null}={}){const calls=[];return {calls,query:async()=>({rows:[]}),connect:async()=>({query:async(sql,params)=>{calls.push({sql,params});if(sql.includes("mcp_link_resolve"))return {rows:[{result:actor}]};if(sql.includes("mcp_link_claim"))return {rows:[{result:{state:"claimed",fingerprint:identity.identity}}]};if(sql.includes("mcp_link_admin"))return {rows:[{result:{state:params[0]==="issue"?"pending":"unlinked"}}]};return {rows:[]};},release(){}})};}
test("unlinked external account can only claim a one-time code, not read any business data",async()=>{
 const pool=fixturePool(),run=(r,over={})=>handleDelegatedMcp({request:r,pool,env,verifyToken:token,...over});
 const listed=await (await run(request("tools/list"))).json();assert.deepEqual(listed.result.tools.map(t=>t.name),["dumich_link_account"]);
 const denied=await (await run(request("tools/call",{name:"dumich_business_list",arguments:{}}))).json();assert.ok(denied.error);
 const code="A".repeat(43),claim=await (await run(request("tools/call",{name:"dumich_link_account",arguments:{code}}))).json();
 assert.equal(JSON.parse(claim.result.content[0].text).state,"claimed");
 const q=pool.calls.find(c=>c.sql.includes("mcp_link_claim"));
 assert.equal(q.params[0],createHash("sha256").update(code).digest("hex"));
 assert.ok(!JSON.stringify(pool.calls).includes(code));
 assert.equal((await run(request("tools/list"),{env:{...env,DUMICH_DEPLOYMENT_ENV:"production"}})).status,503);
 assert.equal((await run(request("tools/list"),{verifyToken:async()=>{throw Error("bad");}})).status,401);
});
test("paired account only advertises read tools, external authentication does not grant writes",async()=>{
 const pool=fixturePool({actor:{id:"alice",tenantId:"tenant-a",role:"owner"}});
 const r=await handleDelegatedMcp({request:request("tools/list"),pool,env,verifyToken:token});
 const tools=(await r.json()).result.tools;assert.ok(tools.some(t=>t.name==="dumich_business_list"));
 assert.ok(tools.every(t=>t.annotations.readOnlyHint===true));
});
test("Graphite issue response contains code once, only digest goes to SQL; explicit confirmation and role required",async()=>{
 const pool=fixturePool(),actor={id:"alice",tenantId:"tenant-a",role:"owner"},json=(b,s=200)=>new Response(JSON.stringify(b),{status:s});
 const run=(b,a=actor)=>handleMcpLinkAdmin({request:new Request("https://api.example.test/v1/chatgpt/access/link",{method:"POST",body:JSON.stringify(b)}),pool,actor:a,env,json,readJson:r=>r.json()});
 assert.equal((await run({op:"issue",confirm:false})).status,400);
 assert.equal((await run({op:"issue",confirm:true},{...actor,role:"viewer"})).status,403);
 const r=await (await run({op:"issue",confirm:true})).json();assert.match(r.code,/^[A-Za-z0-9_-]{43}$/);
 assert.ok(!JSON.stringify(pool.calls).includes(r.code));
 assert.equal(pool.calls.find(c=>c.sql.includes("mcp_link_admin")).params[1],createHash("sha256").update(r.code).digest("hex"));
});
test("external discovery never exposes legacy login and consent or hides required custom scope",async()=>{
 const oauth=createMcpOAuthResource(env);
 const d=await oauth.discovery(new Request(oauth.metadata)).json();
 assert.deepEqual(d.authorization_servers,[config.issuer]);assert.ok(d.scopes_supported.includes("dumich.business.read"));
 assert.equal(oauth.discovery(new Request("https://api.example.test/oauth/login")).status,404);
 const response=oauth.challenge(new Request(config.resource),new Response("denied",{status:401,headers:{"x-dumich-insufficient-scope":"1"}}));
 assert.match(response.headers.get("www-authenticate"),/insufficient_scope/);assert.equal(response.headers.has("x-dumich-insufficient-scope"),false);
});

test("JWKS rotation refreshes unknown keys with a bounded cooldown and shares concurrent requests",async()=>{
 const cfg={...config,jwks:"https://issuer.example.test/rotating-keys"};
 const second=generateKeyPairSync("rsa",{modulusLength:2048}),next={...second.publicKey.export({format:"jwk"}),kid:"rotated",alg:"RS256",use:"sig"};
 const makeNext=()=>{const p=make({}, {kid:"rotated"}).split(".");const body=p.slice(0,2).join(".");return body+"."+sign("RSA-SHA256",Buffer.from(body),second.privateKey).toString("base64url");};
 let calls=0,available=[jwk];const fetch=async()=>{calls++;return new Response(JSON.stringify({keys:available}));};
 await verifyDelegatedToken(make(),cfg,{fetchImpl:fetch,now});
 available=[next];await assert.rejects(verifyDelegatedToken(makeNext(),cfg,{fetchImpl:fetch,now:now+1000}));assert.equal(calls,1);
 await Promise.all([verifyDelegatedToken(makeNext(),cfg,{fetchImpl:fetch,now:now+31000}),verifyDelegatedToken(makeNext(),cfg,{fetchImpl:fetch,now:now+31000})]);assert.equal(calls,2);
 await assert.rejects(verifyDelegatedToken(make(),cfg,{fetchImpl:fetch,now:now+32000}));assert.equal(calls,2);
});

test("signed Telegram read claim is distinct, exact and never inferred from ordinary business scope",async()=>{
 assert.equal((await verifyDelegatedToken(make(),config,{fetchImpl,now})).telegramRead,false);
 assert.equal((await verifyDelegatedToken(make({scope:"openid dumich.business.read dumich.telegram.read"}),config,{fetchImpl,now})).telegramRead,true);
 assert.equal((await verifyDelegatedToken(make({scope:"openid dumich.business.read dumich.telegram.read.extra"}),config,{fetchImpl,now})).telegramRead,false);
 assert.equal((await verifyDelegatedToken(make({permissions:["dumich.telegram.read"]}),config,{fetchImpl,now})).telegramRead,false);
 await assert.rejects(verifyDelegatedToken(make({scope:"openid dumich.telegram.read"}),config,{fetchImpl,now}),e=>e.code==="insufficient_scope");
});
test("Unpaired Neon gateway preserves diagnostics, withholds data and offers pairing",async()=>{
 const pool=fixturePool();
 const run=async(method,name)=> (await handleDelegatedMcp({request:request(method,{name}),pool,env,verifyToken:token,localConsent:true})).json();
 const tools=(await run("tools/list")).result.tools;
 assert.equal(tools.length,6);
 assert.ok(tools.every(t=>t.securitySchemes[0].scopes.join()==="openid"));
 assert.equal(JSON.parse((await run("tools/call","dumich_version")).result.content[0].text).serverVersion,"2.0.0");
 assert.ok((await run("tools/call","dumich_tasks")).error);
});
