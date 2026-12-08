import test from "node:test";
import assert from "node:assert/strict";
import { createOpenAIProvider } from "../src/runtime/openai-provider.js";

test("OpenAI adapter exposes registered tools and returns normalized tool calls", async () => {
  let sent;
  const provider = createOpenAIProvider({
    apiKey: "test-key",
    model: "test-model",
    fetchImpl: async (url, options) => {
      sent = { url, options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ choices: [{ message: {
        role: "assistant", content: null,
        tool_calls: [{ id: "call-memory-1", type: "function", function: { name: "memory.read", arguments: "{\"namespace\":\"profile\",\"key\":\"city\"}" } }]
      } }] }), { status: 200, headers: { "content-type": "application/json" } });
    }
  });
  const result = await provider.complete({
    messages: [{ role: "user", content: "Where is my restaurant?" }],
    memory: [],
    availableTools: [{ name: "memory.read", description: "Read memory", schema: { type: "object", properties: {} } }]
  });
  assert.equal(sent.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(sent.options.headers.authorization, "Bearer test-key");
  assert.equal(sent.body.model, "test-model");
  assert.equal(sent.body.tools[0].function.name, "memory.read");
  assert.deepEqual(result.toolCalls, [{ id: "call-memory-1", name: "memory.read", args: { namespace: "profile", key: "city" } }]);
});

test("OpenAI adapter converts Runtime tool results into correlated OpenAI tool messages", async () => {
  let sent;
  const provider = createOpenAIProvider({
    apiKey: "test-key",
    fetchImpl: async (_url, options) => {
      sent = JSON.parse(options.body);
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "The city is Sochi." } }] }), { status: 200 });
    }
  });
  await provider.complete({
    messages: [
      { role: "user", content: "Read city." },
      { role: "assistant", content: null, tool_calls: [{ id: "call-1", type: "function", function: { name: "memory.read", arguments: "{\"namespace\":\"profile\",\"key\":\"city\"}" } }] },
      { role: "tool", content: JSON.stringify([{ id: "call-1", name: "memory.read", status: "success", result: { status: "found", value: "Sochi" } }]) }
    ],
    availableTools: []
  });
  const toolMessage = sent.messages.find(message => message.role === "tool");
  assert.equal(toolMessage.tool_call_id, "call-1");
  assert.deepEqual(JSON.parse(toolMessage.content), { status: "success", result: { status: "found", value: "Sochi" } });
});

test("OpenAI adapter fails closed without an API key", async () => {
  const provider = createOpenAIProvider({ apiKey: "" });
  await assert.rejects(() => provider.complete({ messages: [] }), { code: "PROVIDER_NOT_CONFIGURED" });
});
