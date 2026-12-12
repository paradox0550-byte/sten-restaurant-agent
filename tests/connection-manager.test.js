import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { sealCredential,openCredential,publicConnection,validateSave,probeCredential,handleConnectionRequest } from "../src/integrations/connection-manager.js";
const env={DUMICH_CONNECTION_ENCRYPTION_KEY:randomBytes(32).toString("hex")};
const fixture=()=>randomBytes(24).toString("base64url");
const json=(body,status=200)=>({body,status});
const actor={tenantId:"tenant-a",actor:"actor-a",role:"owner"};
const call=(path,body,pool,authContext=actor,fetchImpl)=>handleConnectionRequest({request:{method:body?"POST":"GET"},path,authContext,pool,env,json,readJson:async()=>body,fetchImpl});
test("vault uses random nonce and binds credentials to tenant and provider",()=>{
 const value=fixture(),a=sealCredential(value,"tenant-a","yougile",env),b=sealCredential(value,"tenant-a","yougile",env);
 assert.notEqual(a,b);assert.ok(!a.includes(value));assert.equal(openCredential(a,"tenant-a","yougile",env),value);
 assert.throws(()=>openCredential(a,"tenant-b","yougile",env));assert.throws(()=>openCredential(a,"tenant-a","iiko",env));
 assert.throws(()=>sealCredential(value,"tenant-a","yougile",{}),/connection_vault_unavailable/);
});
test("response is explicit allowlist; client cannot supply tenant or URL",()=>{
 const value=publicConnection({provider:"telegram",state:"verified",revision:1,credential_ciphertext:"hidden",tenant_id:"secret-tenant"});
 assert.equal(value.configured,true);assert.ok(!("credential_ciphertext" in value));assert.ok(!("tenant_id" in value));
 assert.throws(()=>validateSave({label:"A",revision:0,credential:fixture(),tenantId:"tenant-b"},"yougile"));
 assert.throws(()=>validateSave({label:"A",revision:0,url:"https://example.org"},"yougile"));
});
test("viewer cannot modify and service tokens cannot list",async()=>{
 const pool={query:async()=>{throw Error("unexpected query");}};
 assert.equal((await call("/v1/connections/yougile/save",{label:"A",revision:0,credential:fixture()},pool,{...actor,role:"viewer"})).status,403);
 assert.equal((await call("/v1/connections",null,pool,{...actor,role:"service"})).status,403);
});
test("save encrypts key and uses server tenant; audit and mutation in same statement",async()=>{
 const value=fixture();let seen;
 const pool={query:async(sql,params)=>{seen={sql,params};return {rows:[{provider:"yougile",label:"A",state:"unverified",revision:1,credential_ciphertext:params[6]}]};}};
 const r=await call("/v1/connections/yougile/save",{label:"A",revision:0,credential:value},pool);
 assert.equal(r.status,200);assert.equal(seen.params[0],"tenant-a");assert.equal(seen.params[3],"actor-a");
 assert.match(seen.sql,/WITH changed AS/);assert.match(seen.sql,/dumich_connection_events/);
 assert.equal(openCredential(seen.params[6],"tenant-a","yougile",env),value);
 assert.ok(!JSON.stringify(r).includes(value));assert.ok(!("credential_ciphertext" in r.body.connection));
});
test("check probes fixed host without redirects, returns no upstream data",async()=>{
 const token=fixture();let fetched;
 const good=await probeCredential("yougile",token,async(url,options)=>{fetched={url,options};return new Response(JSON.stringify({content:[]}));});
 assert.equal(good,true);assert.equal(fetched.url,"https://yougile.com/api-v2/projects?limit=1&offset=0");
 assert.equal(fetched.options.redirect,"error");assert.equal(fetched.options.headers.Authorization,"Bearer "+token);
 assert.equal(await probeCredential("yougile",token,async()=>{throw Error(token);}),false);
 await assert.rejects(probeCredential("remarked",token,async()=>{throw Error("unexpected");}),/provider_probe_not_available/);
});
test("stale revision is rejected, disconnect removes credential",async()=>{
 const missing={query:async()=>({rows:[]})};
 assert.equal((await call("/v1/connections/yougile/pause",{revision:1},missing)).status,409);
 let statement;
 const pool={query:async(sql)=>{statement=sql;return {rows:[{provider:"yougile",state:"disconnected",revision:2}]};}};
 const result=await call("/v1/connections/yougile/disconnect",{revision:1},pool);
 assert.match(statement,/THEN NULL ELSE credential_ciphertext/);
 assert.equal(result.body.connection.configured,false);
});
test("tenant listing excludes private fields and does not expose audit to viewers",async()=>{
 let count=0;
 const pool={query:async(sql,params)=>{count++;assert.equal(params[0],"tenant-a");return {rows:[{provider:"yougile",state:"verified",credential_ciphertext:"private"}]};}};
 const r=await call("/v1/connections",null,pool,{...actor,role:"viewer"});
 assert.equal(count,1);assert.equal(r.body.canManage,false);assert.equal(r.body.providers.length,5);assert.deepEqual(r.body.events,[]);
 assert.ok(!JSON.stringify(r).includes("private"));
});
