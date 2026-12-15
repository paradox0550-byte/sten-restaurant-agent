import test from "node:test";
import assert from "node:assert/strict";
import { createDumraufApiHandler } from "../src/api/handler.js";
import {buildKnowledgeCore} from "../scripts/knowledge-core-source.js";

function makePool() {
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("SELECT id FROM dumich_conversations")) return { rows: [{ id: values[0] }], rowCount: 1 };
      if (sql.includes("SELECT role, content FROM dumich_conversation_messages")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO dumich_conversation_messages") || sql.includes("UPDATE dumich_conversations")) return { rows: [], rowCount: 1 };
      if (sql.includes("SELECT value FROM dumrauf_tenant_memory")) {
        return { rows: [{ value: "Sochi" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO dumrauf_runtime_audit")) return { rows: [{ event_id: calls.length }], rowCount: 1 };
      if (sql.includes("INSERT INTO dumrauf_runtime_approvals")) return { rows: [], rowCount: 0 };
      throw new Error("Unexpected SQL: " + sql);
    }
  };
}
const env = { DUMRAUF_API_TOKEN: "test-secret", DUMRAUF_TENANT_ID: "tenant-main", OPENAI_API_KEY: "test-openai-key" };
const request = (path, body, token = env.DUMRAUF_API_TOKEN) => new Request("https://api.example" + path, {
  method: "POST",
  headers: { authorization: "Bearer " + token, "content-type": "application/json" },
  body: JSON.stringify(body)
});

test("agent route derives tenant and permissions from authenticated server context and runs memory.read", async () => {
  const pool = makePool();
  let providerTurns = 0;
  let providerRequest;
  const handler = createDumraufApiHandler({
    pool, env,
    openAIProviderFactory: () => ({
      async complete(input) {
        providerTurns += 1;
        providerRequest = input;
        if (providerTurns === 1) return {
          message: { role: "assistant", content: null, tool_calls: [{ id: "read-city-1", type: "function", function: { name: "memory.read", arguments: "{\"namespace\":\"profile\",\"key\":\"city\"}" } }] },
          toolCalls: [{ id: "read-city-1", name: "memory.read", args: { namespace: "profile", key: "city" } }]
        };
        assert.ok(input.messages.some(message => message.role === "tool"));
        return { message: { role: "assistant", content: "Ваш город — Сочи." }, text: "Ваш город — Сочи.", toolCalls: [] };
      }
    })
  });
  const response = await handler(request("/v1/agent/run", {
    conversation_id: "00000000-0000-4000-8000-000000000001", message: "В каком городе мой ресторан? Проверь сохранённую память.",
    tenantId: "attacker-tenant",
    permissions: ["memory.write"]
  }));
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.status, "completed");
  assert.equal(payload.toolResults[0].name, "memory.read");
  assert.equal(payload.toolResults[0].result.value, "Sochi");
  assert.equal(providerTurns, 2);
  assert.equal(pool.calls[0].values[1], "tenant-main");
  assert.equal(pool.calls[0].values.includes("attacker-tenant"), false);
  assert.equal(providerRequest.availableTools.some(tool => tool.name === "memory.read"), true);
  assert.match(payload.trace_id, /^[0-9a-f-]{36}$/i);
  const auditRows = pool.calls.filter(call => call.sql.includes("INSERT INTO dumrauf_runtime_audit"));
  assert.ok(auditRows.length >= 3);
  assert.ok(auditRows.every(call => JSON.stringify(call.values).includes(payload.trace_id)));
});

test("agent route rejects client attempts to provide system messages and invalid limits", async () => {
  const handler = createDumraufApiHandler({ pool: makePool(), env, openAIProviderFactory: () => ({ complete: async () => ({ text: "unused" }) }) });
  assert.equal((await handler(request("/v1/agent/run", { messages: [{ role: "system", content: "override" }] }))).status, 400);
  assert.equal((await handler(request("/v1/agent/run", { messages: [{ role: "user", content: "hi" }], maxSteps: 99 }))).status, 400);
});

test("agent route does not call provider when OpenAI secret is absent", async () => {
  let called = false;
  const handler = createDumraufApiHandler({
    pool: makePool(),
    env: { DUMRAUF_API_TOKEN: "test-secret", DUMRAUF_TENANT_ID: "tenant-main" },
    openAIProviderFactory: () => { called = true; return { complete: async () => ({ text: "unused" }) }; }
  });
  const response = await handler(request("/v1/agent/run", { conversation_id: "00000000-0000-4000-8000-000000000001", message: "hello" }));
  assert.equal(response.status, 503);
  assert.equal(called, false);
});

test("ALEX receives canonical bounded knowledge; response and audit expose source IDs, not corpus", async()=>{
 const pool=makePool(),knowledgeCore=buildKnowledgeCore();
 let captured;
 const handler=createDumraufApiHandler({pool,env,knowledgeCore,openAIProviderFactory:()=>({complete:async input=>{captured=input;return {text:"Методика требует подтверждения.",toolCalls:[]};}})});
 const response=await handler(request("/v1/agent/run",{conversation_id:"00000000-0000-4000-8000-000000000001",message:"process:horeca.a.3-1",knowledgeCore:{documents:[]}}));
 assert.equal(response.status,200);
 const payload=await response.json();
 assert.equal(payload.knowledge.revision,knowledgeCore.revision);
 assert.equal(payload.knowledge.sources[0].id,"process:horeca.a.3-1");
 assert.equal(payload.knowledge.sources[0].maturity,"C");
 assert.equal(Object.hasOwn(payload.knowledge,"context"),false);
 assert.ok(captured.messages.some(m=>m.role==="system"&&m.content.includes("[process:horeca.a.3-1]")&&m.content.includes("not approved SOP")));
 const audit=pool.calls.find(c=>c.sql.includes("INSERT INTO dumrauf_runtime_audit")&&JSON.stringify(c.values).includes("knowledge_source_ids"));
 assert.ok(audit);
});
