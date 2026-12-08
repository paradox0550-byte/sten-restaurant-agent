import test from "node:test";
import assert from "node:assert/strict";
import {
  ProviderRegistry, ToolRegistry, InMemoryTenantMemory, InMemoryAuditSink,
  createStenRuntime
} from "../src/runtime/index.js";

function makeRuntime({ complete, memory = new InMemoryTenantMemory(), audit = new InMemoryAuditSink() }) {
  const providers = new ProviderRegistry().register("mock", { complete });
  const tools = new ToolRegistry().register({
    name: "memory.read",
    approval: "not_required",
    description: "Read a tenant-scoped saved fact.",
    schema: {
      type: "object", additionalProperties: false, required: ["namespace", "key"],
      properties: { namespace: { type: "string" }, key: { type: "string" } }
    },
    execute: ({ tenantId, namespace, key }) => memory.get({ tenantId, namespace, key })
  });
  return { runtime: createStenRuntime({ providers, tools, memory, audit }), memory, audit };
}

test("acceptance: model-originated memory.read call is executed and its result is returned to the next model turn", async () => {
  let turn = 0;
  let toolMessage;
  const { runtime } = makeRuntime({ complete: async request => {
    turn++;
    if (turn === 1) return {
      message: { role: "assistant", content: null, tool_calls: [{ id: "ac-1", type: "function", function: { name: "memory.read", arguments: '{"namespace":"profile","key":"covers"}' } }] },
      toolCalls: [{ id: "ac-1", name: "memory.read", args: { namespace: "profile", key: "covers" } }]
    };
    toolMessage = request.messages.find(item => item.role === "tool");
    return { text: "В ресторане 0 посадочных мест." };
  }});
  await runtime.writeMemory({ tenantId: "org-a", namespace: "profile", key: "covers", value: 0 });
  const result = await runtime.runAgent({ tenantId: "org-a", providerId: "mock", permissions: ["memory.read"], messages: [{ role: "user", content: "Сколько мест?" }], traceId: "acceptance-trace" });
  assert.equal(result.status, "completed");
  assert.equal(result.toolResults[0].result.status, "found");
  assert.equal(result.toolResults[0].result.value, 0);
  assert.equal(toolMessage.tool_call_id, "ac-1");
  assert.match(toolMessage.content, /"value":0/);
});

test("acceptance: empty memory remains not_found and is never coerced to numeric zero", async () => {
  let turn = 0;
  const { runtime } = makeRuntime({ complete: async () => ++turn === 1
    ? { toolCalls: [{ id: "empty-1", name: "memory.read", args: { namespace: "profile", key: "covers" } }] }
    : { text: "Количество мест не указано." } });
  const result = await runtime.runAgent({ tenantId: "org-a", providerId: "mock", permissions: ["memory.read"] });
  assert.equal(result.toolResults[0].result.status, "not_found");
  assert.equal(result.toolResults[0].result.value, null);
  assert.notEqual(result.toolResults[0].result.value, 0);
  assert.equal(result.response.text, "Количество мест не указано.");
});

test("acceptance: a stored numeric zero is a found value, distinct from empty memory", async () => {
  const { runtime } = makeRuntime({ complete: async () => ({ text: "ok" }) });
  await runtime.writeMemory({ tenantId: "org-a", namespace: "profile", key: "covers", value: 0 });
  const found = await runtime.readMemory({ tenantId: "org-a", namespace: "profile", key: "covers" });
  const missing = await runtime.readMemory({ tenantId: "org-a", namespace: "profile", key: "tables" });
  assert.deepEqual(found, { status: "found", value: 0 });
  assert.deepEqual(missing, { status: "not_found", value: null });
});

test("acceptance: one organization's memory is invisible to another organization", async () => {
  const { runtime } = makeRuntime({ complete: async () => ({ text: "ok" }) });
  await runtime.writeMemory({ tenantId: "org-a", namespace: "profile", key: "city", value: "Sochi" });
  assert.deepEqual(await runtime.readMemory({ tenantId: "org-b", namespace: "profile", key: "city" }), { status: "not_found", value: null });
});

test("acceptance: memory.read is denied when the trusted permission is absent", async () => {
  let turn = 0;
  const { runtime } = makeRuntime({ complete: async () => ++turn === 1
    ? { toolCalls: [{ id: "denied-1", name: "memory.read", args: { namespace: "profile", key: "city" } }] }
    : { text: "Доступ запрещён." } });
  const result = await runtime.runAgent({ tenantId: "org-a", providerId: "mock", permissions: [] });
  assert.equal(result.status, "needs_attention");
  assert.equal(result.toolResults[0].status, "error");
  assert.equal(result.toolResults[0].error.code, "TOOL_FORBIDDEN");
});

test("acceptance: provider failure is traced and propagated without fabricating an answer", async () => {
  const audit = new InMemoryAuditSink();
  const { runtime } = makeRuntime({ audit, complete: async () => { throw Object.assign(new Error("provider unavailable"), { code: "MODEL_PROVIDER_ERROR", details: { httpStatus: 429, providerCode: "insufficient_quota" } }); } });
  await assert.rejects(() => runtime.runAgent({ tenantId: "org-a", providerId: "mock", traceId: "provider-failure-trace" }), /provider unavailable/);
  const events = audit.list({ tenantId: "org-a" }).filter(event => event.metadata?.trace_id === "provider-failure-trace");
  assert.ok(events.some(event => event.type === "agent.model.request"));
  assert.ok(events.some(event => event.type === "agent.model.error" && event.metadata.code === "MODEL_PROVIDER_ERROR" && event.metadata.provider_http_status === 429 && event.metadata.provider_error_code === "insufficient_quota"));
});

test("acceptance: model conversation history retains assistant tool call and tool result for the next turn", async () => {
  let turn = 0;
  let secondTurnMessages;
  const { runtime } = makeRuntime({ complete: async request => {
    turn++;
    if (turn === 1) return {
      message: { role: "assistant", content: null, tool_calls: [{ id: "history-1", type: "function", function: { name: "memory.read", arguments: '{"namespace":"profile","key":"city"}' } }] },
      toolCalls: [{ id: "history-1", name: "memory.read", args: { namespace: "profile", key: "city" } }]
    };
    secondTurnMessages = request.messages;
    return { text: "Город — Сочи." };
  }});
  await runtime.writeMemory({ tenantId: "org-a", namespace: "profile", key: "city", value: "Sochi" });
  const result = await runtime.runAgent({ tenantId: "org-a", providerId: "mock", permissions: ["memory.read"], messages: [{ role: "user", content: "Где ресторан?" }] });
  assert.equal(result.status, "completed");
  assert.ok(secondTurnMessages.some(message => message.role === "assistant" && message.tool_calls?.[0]?.id === "history-1"));
  assert.ok(secondTurnMessages.some(message => message.role === "tool" && message.tool_call_id === "history-1" && message.content.includes("Sochi")));
});
