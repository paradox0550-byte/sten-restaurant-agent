import test from "node:test";
import assert from "node:assert/strict";
import {handleYouGileMcp} from "../src/api/yougile-mcp-handler.js";
import {handleYouGileRequest} from "../src/api/yougile-handler.js";

function restrictedEnv(configured){
  return new Proxy({DUMRAUF_TENANT_ID:configured},{
    get(target,key){
      if(key!=="DUMRAUF_TENANT_ID")throw Error("unexpected config access");
      return target[key];
    }
  });
}
function request(method,params){
  return new Request("https://example.test/mcp",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})
  });
}

test("MCP denies foreign and unconfigured tenants access to legacy integration before credential or upstream access",async()=>{
  for(const configured of ["tenant-a",undefined]){
    let upstreamCalls=0, databaseCalls=0;
    const base={tenantId:"tenant-b",actorId:"user-b",env:restrictedEnv(configured),
      pool:{query(){databaseCalls++;throw Error("unexpected database access");}},
      fetchImpl(){upstreamCalls++;throw Error("external access");}};
    const list=await handleYouGileMcp({...base,request:request("tools/list",{})});
    assert.equal(list.status,200);
    const names=(await list.json()).result.tools.map(tool=>tool.name);
    assert.ok(names.includes("dumich_health"));
    assert.ok(names.every(name=>name.startsWith("dumich_")));
    for(const name of ["yougile_list_projects","yougile_list_boards","yougile_list_columns","yougile_list_users","yougile_list_tasks","yougile_get_task","yougile_prepare_task","yougile_prepare_structure"]){
      const response=await handleYouGileMcp({...base,request:request("tools/call",{name,arguments:{tenantId:configured}})});
      assert.equal(response.status,200);
      const result=(await response.json()).result;
      assert.equal(result.isError,true);
      assert.equal(JSON.parse(result.content[0].text).error,"yougile_not_configured");
    }
    assert.equal(upstreamCalls,0);
    assert.equal(databaseCalls,0);
  }
});

test("handleYouGileRequest denies foreign and unconfigured tenants before upstream access",async()=>{
  for(const configured of ["tenant-a",undefined]){
    const response=await handleYouGileRequest({tenantId:"tenant-b",actorId:"user-b",env:restrictedEnv(configured),fetchImpl:()=>{throw Error("external access");}});
    assert.equal(response.status,403);
    assert.equal((await response.json()).error,"yougile_tenant_not_configured");
  }
});
