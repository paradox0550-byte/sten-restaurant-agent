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
test("DUMICH diagnostics retain tenant and actor checks", async () => {
  const request = req({jsonrpc:"2.0",id:10,method:"tools/call",params:{name:"dumich_health"}});
  assert.equal((await handleYouGileMcp({...base,tenantId:"other",request})).status,403);
  assert.equal((await handleYouGileMcp({...base,actorId:"",request})).status,403);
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
