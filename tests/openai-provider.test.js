import test from "node:test";
import assert from "node:assert/strict";
import { createOpenAIProvider } from "../src/runtime/openai-provider.js";

function response(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return payload; } };
}

test("OpenAI adapter implements provider contract and returns normalized text and usage", async () => {
  let sent;
  const provider = createOpenAIProvider({
    apiKey: "test-secret",
    model: "test-model",
    fetchImpl: async (url, options) => {
      sent = { url, options };
      return response({ model: "test-model", choices: [{ finish_reason: "stop", message: { role: "assistant", content: "Готово" } }], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } });
    }
  });
  const result = await provider.complete({ messages: [{ role: "user", content: "Привет" }] });
  assert.equal(sent.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(sent.options.headers.authorization, "Bearer test-secret");
  assert.equal(result.text, "Готово");
  assert.deepEqual(result.usage, { promptTokens: 10, completionTokens: 4, totalTokens: 14 });
});

test("OpenAI adapter exposes model tool calls in Runtime format and supplies available tools", async () => {
  let body;
  const provider = createOpenAIProvider({
    apiKey: "test-secret",
    fetchImpl: async (_url, options) => {
      body = JSON.parse(options.body);
      return response({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "memory.read", arguments: '{"namespace":"profile","key":"seats"}' } }] } }] });
    }
  });
  const result = await provider.complete({
    messages: [{ role: "user", content: "Сколько мест?" }],
    availableTools: [{ name: "memory.read", description: "Read memory", schema: { type: "object", properties: { namespace: { type: "string" }, key: { type: "string" } }, required: ["namespace", "key"] } }]
  });
  assert.equal(body.tools[0].function.name, "memory.read");
  assert.equal(body.tool_choice, "auto");
  assert.deepEqual(result.toolCalls, [{ id: "call_1", name: "memory.read", args: { namespace: "profile", key: "seats" } }]);
});

test("OpenAI adapter keeps memory status explicit in the model context", async () => {
  let body;
  const provider = createOpenAIProvider({ apiKey: "test-secret", fetchImpl: async (_url, options) => { body = JSON.parse(options.body); return response({ choices: [{ message: { role: "assistant", content: "Данных нет" } }] }); } });
  await provider.complete({ messages: [], memory: [{ status: "not_found", value: null }] });
  assert.match(body.messages[0].content, /not_found/);
  assert.match(body.messages[0].content, /never infer zero/);
});

test("OpenAI adapter fails closed when API key is missing", async () => {
  const provider = createOpenAIProvider({ apiKey: "", fetchImpl: async () => { throw new Error("must not call network"); } });
  await assert.rejects(() => provider.complete(), { code: "MODEL_API_KEY_MISSING" });
});

test("OpenAI adapter returns sanitized provider errors without leaking response body", async () => {
  const provider = createOpenAIProvider({ apiKey: "test-secret", fetchImpl: async () => response({ error: { message: "private provider detail", code: "invalid_api_key" } }, 401) });
  await assert.rejects(() => provider.complete(), error => error.code === "MODEL_PROVIDER_ERROR" && error.details.httpStatus === 401 && !error.message.includes("private"));
});

test("OpenAI adapter rejects malformed tool arguments", async () => {
  const provider = createOpenAIProvider({ apiKey: "test-secret", fetchImpl: async () => response({ choices: [{ message: { role: "assistant", tool_calls: [{ id: "call_2", function: { name: "memory.read", arguments: "not-json" } }] } }] }) });
  await assert.rejects(() => provider.complete(), { code: "MODEL_TOOL_ARGUMENTS_INVALID" });
});
