import test from "node:test";
import assert from "node:assert/strict";
import { createDumraufApiHandler } from "../src/api/handler.js";

function fakePool() {
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("SELECT value FROM dumrauf_tenant_memory")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO dumich_conversations")) return { rows: [{ id: "11111111-1111-4111-8111-111111111111", title: values[2], created_at: "2026-12-09T00:00:00.000Z", updated_at: "2026-12-09T00:00:00.000Z" }], rowCount: 1 };
      if (sql.includes("SELECT id FROM dumich_conversations")) return { rows: [{ id: values[0] }], rowCount: 1 };
      if (sql.includes("SELECT role, content FROM dumich_conversation_messages")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO dumich_conversation_messages")) return { rows: [], rowCount: 1 };
      if (sql.includes("UPDATE dumich_conversations")) return { rows: [], rowCount: 1 };
      if (sql.includes("INSERT INTO dumrauf_runtime_approvals")) return { rows: [{ fingerprint: values[1] }], rowCount: 1 };
      if (sql.includes("INSERT INTO dumrauf_tenant_memory")) return { rows: [], rowCount: 1 };
      if (sql.includes("INSERT INTO dumrauf_runtime_audit")) return { rows: [{ event_id: 1 }], rowCount: 1 };
      if (sql.includes("SELECT event_id, tenant_id")) return { rows: [], rowCount: 0 };
      if (sql.includes("SELECT current_database()")) return { rows: [{ database: "dumrauf_test", checked_at: "2026-12-03T00:00:00.000Z" }], rowCount: 1 };
      throw new Error("Unexpected SQL: " + sql);
    }
  };
}
const env = { DUMRAUF_API_TOKEN: "test-secret-token", DUMRAUF_TENANT_ID: "tenant-main" };
const request = (path, { method = "GET", body, token = env.DUMRAUF_API_TOKEN } = {}) => new Request("https://api.example" + path, {
  method, headers: { authorization: token ? "Bearer " + token : "", ...(body === undefined ? {} : { "content-type": "application/json" }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) })
});

test("rejects missing or incorrect bearer credentials", async () => {
  const handler = createDumraufApiHandler({ pool: fakePool(), env });
  assert.equal((await handler(request("/v1/health", { token: "" }))).status, 401);
  assert.equal((await handler(request("/v1/health", { token: "wrong" }))).status, 401);
});

test("tenant identity is server-derived and cannot be supplied by request", async () => {
  const pool = fakePool();
  const handler = createDumraufApiHandler({ pool, env });
  const response = await handler(request("/v1/memory", { method: "POST", body: { tenantId: "attacker-tenant", namespace: "profile", key: "city", value: "Sochi" } }));
  assert.equal(response.status, 201);
  assert.equal(pool.calls[0].values[0], "tenant-main");
  assert.equal(pool.calls[0].values.includes("attacker-tenant"), false);
});

test("health and memory routes use the configured database and tenant", async () => {
  const pool = fakePool();
  const handler = createDumraufApiHandler({ pool, env });
  assert.equal((await handler(request("/v1/health"))).status, 200);
  assert.equal((await handler(request("/v1/memory?namespace=profile&key=city"))).status, 200);
});

test("core analysis endpoint invokes the DUMRAUF intelligence engine and writes an audit event", async () => {
  const pool = fakePool();
  const handler = createDumraufApiHandler({ pool, env, clock: () => "2026-12-03T00:00:00.000Z" });
  const response = await handler(request("/v1/core/analyze", { method: "POST", body: { query: "Проверить операционную ситуацию ресторана", knowledge: [], profile: {} } }));
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.analysis.stage, 12);
  assert.equal(payload.analysis.status, "analysis_needs_review");
  assert.ok(pool.calls.some(call => call.sql.includes("dumrauf_runtime_audit")));
});

test("rejects invalid analysis payloads and oversized bodies", async () => {
  const handler = createDumraufApiHandler({ pool: fakePool(), env });
  assert.equal((await handler(request("/v1/core/analyze", { method: "POST", body: { query: "" } }))).status, 400);
  const oversized = new Request("https://api.example/v1/core/analyze", { method: "POST", headers: { authorization: "Bearer " + env.DUMRAUF_API_TOKEN }, body: "x".repeat(1_000_001) });
  assert.equal((await handler(oversized)).status, 413);
});


test("agent API uses an owned persistent conversation and derives tenant, actor and tool grants on the server", async () => {
  const pool = fakePool();
  const originalFetch = globalThis.fetch;
  const providerRequests = [];
  let turn = 0;
  globalThis.fetch = async (url, options) => {
    const payload = JSON.parse(options.body);
    providerRequests.push(payload);
    turn++;
    const message = turn === 1
      ? { role: "assistant", content: null, tool_calls: [{ id: "api-memory-1", type: "function", function: { name: "memory.read", arguments: '{"namespace":"profile","key":"restaurant"}' } }] }
      : { role: "assistant", content: "No saved restaurant fact was found." };
    return new Response(JSON.stringify({ choices: [{ message, finish_reason: turn === 1 ? "tool_calls" : "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const handler = createDumraufApiHandler({ pool, env: { ...env, OPENAI_API_KEY: "test-openai-key" } });
    const conversationId = "11111111-1111-4111-8111-111111111111";
    const created = await handler(request("/v1/conversations", { method: "POST", body: { title: "Тестовый диалог" } }));
    assert.equal(created.status, 201);
    const response = await handler(request("/v1/agent/run", {
      method: "POST",
      body: {
        conversation_id: conversationId,
        message: "What restaurant profile is saved?",
        tenantId: "attacker-tenant",
        actor: "attacker-actor",
        permissions: ["task.create", "admin"]
      }
    }));
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.match(payload.trace_id, /^[0-9a-f-]{36}$/);
    assert.equal(payload.status, "completed");
    assert.equal(payload.response, "No saved restaurant fact was found.");
    assert.equal(payload.toolResults[0].name, "memory.read");
    assert.equal(payload.toolResults[0].status, "success");
    assert.equal(payload.toolResults[0].result.status, "not_found");
    assert.deepEqual(providerRequests[0].tools.map(tool => tool.function.name), ["memory.read"]);
    assert.ok(pool.calls.some(call => call.sql.includes("INSERT INTO dumich_conversation_messages") && call.values[3] === "What restaurant profile is saved?"));
    assert.ok(pool.calls.some(call => call.sql.includes("INSERT INTO dumich_conversation_messages") && call.values[3] === "No saved restaurant fact was found."));
    const auditCalls = pool.calls.filter(call => call.sql.includes("INSERT INTO dumrauf_runtime_audit"));
    assert.ok(auditCalls.length >= 3);
    for (const call of auditCalls) {
      assert.equal(call.values[0], "tenant-main");
      const metadata = JSON.parse(call.values[5]);
      assert.equal(metadata.organization_id, "tenant-main");
      if (metadata.trace_id) assert.equal(metadata.trace_id, payload.trace_id);
    }
    assert.equal(pool.calls.some(call => call.values.includes("attacker-tenant")), false);
    assert.equal(pool.calls.some(call => call.values.includes("attacker-actor")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("agent API reports provider quota exhaustion as a retryable service error with trace id", async () => {
  const pool = fakePool();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: { code: "credit_balance_exhausted", message: "insufficient credits" }
  }), { status: 429, headers: { "content-type": "application/json" } });
  try {
    const handler = createDumraufApiHandler({ pool, env: { ...env, OPENAI_API_KEY: "test-openai-key" } });
    const conversationId = "11111111-1111-4111-8111-111111111111";
    const response = await handler(request("/v1/agent/run", {
      method: "POST",
      body: { conversation_id: conversationId, message: "Проверь сохранённую память" }
    }));
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.error, "model_provider_unavailable");
    assert.match(payload.message, /credit balance is exhausted/i);
    assert.match(payload.trace_id, /^[0-9a-f-]{36}$/);
    const errorAudit = pool.calls.find(call => call.sql.includes("INSERT INTO dumrauf_runtime_audit") && JSON.parse(call.values[5]).code === "MODEL_PROVIDER_ERROR");
    assert.ok(errorAudit);
    assert.equal(JSON.parse(errorAudit.values[5]).trace_id, payload.trace_id);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("legacy service token still reaches health and MCP with discovery configured", async () => {
  const handler = createDumraufApiHandler({pool:fakePool(), env:{...env,DUMICH_MCP_RESOURCE_URL:"https://api.example/mcp",DUMICH_MCP_AUTHORIZATION_SERVER:"https://oauth.example/neondb/auth"}});
  assert.equal((await handler(request("/v1/health"))).status,200);
  const response = await handler(request("/mcp",{method:"POST",body:{jsonrpc:"2.0",id:1,method:"tools/list"}}));
  assert.equal(response.status,200);
  assert.ok((await response.json()).result.tools.some(item=>item.name==="dumich_health"));
});
