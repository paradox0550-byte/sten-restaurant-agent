import test from "node:test";
import assert from "node:assert/strict";
import { handleYouGileMcp } from "../src/api/yougile-mcp-handler.js";

const response = (status, data) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data) });
const req = (body) => new Request("https://example.test/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const base = { tenantId: "tenant-1", actorId: "fixture-user", env: { DUMRAUF_TENANT_ID: "tenant-1", YOUGILE_API_KEY: "test-key" }, pool: {}, clock: () => new Date() };

test("MCP initialize negotiates protocol and advertises tools", async () => {
  const r = await handleYouGileMcp({ ...base, request: req({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }) });
  const body = await r.json();
  assert.equal(body.result.protocolVersion, "2025-03-26");
  assert.equal(body.result.serverInfo.name, "dumrauf-yougile");
});
test("MCP tools/list exposes read and prepare tools but no execute tool", async () => {
  const r = await handleYouGileMcp({ ...base, request: req({ jsonrpc: "2.0", id: 2, method: "tools/list" }) });
  const body = await r.json();
  const names = body.result.tools.map(x => x.name);
  assert.ok(names.includes("yougile_list_projects"));
  assert.ok(names.includes("yougile_prepare_task"));
  assert.ok(!names.some(x => /execute|create_task/i.test(x)));
});
test("MCP tool call reads projects using server-side YouGile key", async () => {
  let auth;
  const r = await handleYouGileMcp({
    ...base,
    request: req({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "yougile_list_projects", arguments: { limit: 10 } } }),
    env: { ...base.env, YOUGILE_BASE_URL: "https://yougile.test/api-v2" },
    fetchImpl: async (url, init) => { auth = init.headers.Authorization; return response(200, { content: [{ id: "p1", title: "Test" }], paging: { next: false } }); }
  });
  const body = await r.json();
  assert.equal(body.result.isError, false);
  assert.match(body.result.content[0].text, /"id":"p1"/);
  assert.equal(auth, "Bearer test-key");
});
test("MCP rejects unknown tools", async () => {
  const r = await handleYouGileMcp({ ...base, request: req({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "yougile_execute_task", arguments: {} } }) });
  const body = await r.json();
  assert.equal(body.error.code, -32602);
});

test("MCP advertises structure preparation but no direct structure write tools", async () => {
  const r = await handleYouGileMcp({ ...base, request: req({ jsonrpc: "2.0", id: 5, method: "tools/list" }) });
  const names = (await r.json()).result.tools.map(x => x.name);
  assert.ok(names.includes("yougile_prepare_structure"));
  assert.ok(!names.includes("yougile_create_project"));
  assert.ok(!names.includes("yougile_create_board"));
  assert.ok(!names.includes("yougile_create_column"));
});

test("DUMICH diagnostics work without YouGile credentials and never reveal secrets", async () => {
  const env = { DUMRAUF_TENANT_ID: "tenant-1" };
  const call = async (name) => {
    const response = await handleYouGileMcp({...base,env,request:req({jsonrpc:"2.0",id:9,method:"tools/call",params:{name,arguments:{}}})});
    return (await response.json()).result;
  };
  const health = await call("dumich_health");
  assert.deepEqual(JSON.parse(health.content[0].text),{mcp:"available",upstreamVerified:false});
  const status = await call("dumich_integration_status");
  assert.deepEqual(JSON.parse(status.content[0].text),{yougile:{configured:false,connectivity:"not_checked"}});
  const caps = JSON.parse((await call("dumich_capabilities")).content[0].text);
  assert.ok(caps.tools.includes("dumich_health"));
  assert.ok(!caps.tools.includes("yougile_prepare_task"));
  assert.equal((await call("yougile_list_projects")).isError,true);
});
test("DUMICH diagnostics retain required trusted tenant and actor checks", async () => {
  const request = () => req({jsonrpc:"2.0",id:10,method:"tools/call",params:{name:"dumich_health"}});
  assert.equal((await handleYouGileMcp({...base,tenantId:"",request:request()})).status,403);
  assert.equal((await handleYouGileMcp({...base,actorId:"",request:request()})).status,403);
  assert.equal((await handleYouGileMcp({...base,tenantId:"other",request:request()})).status,200);
});

test("Separate workspace can initialize and use only core tools; shared credentials never used", async () => {
  for (const env of [base.env, {YOUGILE_API_KEY:"shared-secret"}, {}]) {
    const call = async (method,params={}) => {
      const r = await handleYouGileMcp({...base,tenantId:"other",env,
        request:req({jsonrpc:"2.0",id:20,method,params}),
        fetchImpl:()=>{throw new Error("Unexpected upstream access")},
        pool:{query:async(sql)=>{assert.equal(sql,"SELECT 1 AS connectivity_check");return {rows:[{connectivity_check:1}]};}}
      });
      assert.equal(r.status,200);
      return (await r.json()).result;
    };
    assert.match((await call("initialize",{protocolVersion:"2025-03-26"})).instructions,/not enabled/);
    const names=(await call("tools/list")).tools.map(t=>t.name);
    assert.equal(names.length,6);
    assert.ok(names.every(n=>n.startsWith("dumich_")));
    const tool=async(name)=>call("tools/call",{name,arguments:{tenantId:"tenant-1"}});
    assert.deepEqual(JSON.parse((await tool("dumich_capabilities")).content[0].text).tools,names);
    assert.equal(JSON.parse((await tool("dumich_integration_status")).content[0].text).yougile.configured,false);
    assert.equal(JSON.parse((await tool("dumich_database_health")).content[0].text).database,"available");
    for (const name of ["yougile_list_projects","yougile_prepare_task","yougile_prepare_structure"]) {
      const denied=await tool(name);
      assert.equal(denied.isError,true);
      assert.equal(JSON.parse(denied.content[0].text).error,"yougile_not_configured");
    }
  }
});
test("Database diagnostic fails closed without leaking details", async () => {
  const response=await handleYouGileMcp({...base,request:req({jsonrpc:"2.0",id:21,method:"tools/call",params:{name:"dumich_database_health"}}),pool:{query:async()=>{throw new Error("private diagnostic detail");}}});
  const result=(await response.json()).result;
  assert.equal(result.isError,true);
  assert.deepEqual(JSON.parse(result.content[0].text),{database:"unavailable"});
});


test("MCP discovery declares OAuth and accurate read/write annotations", async () => {
  for (const env of [base.env, { DUMRAUF_TENANT_ID: "tenant-1" }]) {
    const response = await handleYouGileMcp({...base,env,request:req({jsonrpc:"2.0",id:12,method:"tools/list"})});
    const {result:{tools}} = await response.json();
    assert.ok(tools.length >= 4);
    for (const tool of tools) {
      assert.deepEqual(tool.securitySchemes,[{type:"oauth2",scopes:["openid"]}]);
      assert.deepEqual(tool._meta.securitySchemes,tool.securitySchemes);
      assert.equal(tool.annotations.readOnlyHint,!tool.name.startsWith("yougile_prepare_"));
      assert.equal(tool.annotations.destructiveHint,false);
      assert.equal(tool.annotations.openWorldHint,tool.name.startsWith("yougile_"));
      assert.equal(typeof tool.title,"string");
    }
  }
});
test("MCP transport declines standalone SSE with explicit Allow header", async () => {
  const response = await handleYouGileMcp({...base,request:new Request("https://example.test/mcp")});
  assert.equal(response.status,405);
  assert.equal(response.headers.get("allow"),"POST");
});

test("Universal catalog is available without YouGile and hides other tenant configuration", async()=>{
 const response=await handleYouGileMcp({...base,tenantId:"other",request:req({jsonrpc:"2.0",id:30,method:"tools/call",params:{name:"dumich_list_integrations"}})});
 const providers=JSON.parse((await response.json()).result.content[0].text).providers;
 for(const id of ["iiko","premium_bonus","remarked","telegram"]) assert.ok(providers.some(p=>p.id===id));
 assert.equal(providers.find(p=>p.id==="yougile").configured,false);
 assert.ok(providers.every(p=>p.connectivity==="not_checked"));
});
