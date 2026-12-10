import test from "node:test";
import assert from "node:assert/strict";
import {handleYouGileMcp} from "../src/api/yougile-mcp-handler.js";
import {handleYouGileRequest} from "../src/api/yougile-handler.js";
for(const handler of [handleYouGileMcp,handleYouGileRequest]){
 test(handler.name+" denies foreign and unconfigured tenants before upstream access",async()=>{
 for(const configured of ["tenant-a",undefined]){
 const env=new Proxy({DUMRAUF_TENANT_ID:configured},{get(target,key){if(key!=="DUMRAUF_TENANT_ID")throw Error("unexpected config access");return target[key];}});
 const response=await handler({tenantId:"tenant-b",actorId:"user-b",env,fetchImpl:()=>{throw Error("external access");}});
 assert.equal(response.status,403);
 assert.equal((await response.json()).error,"yougile_tenant_not_configured");
 }
 });
}
