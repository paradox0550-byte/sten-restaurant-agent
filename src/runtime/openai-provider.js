import { RuntimeError } from "./errors.js";

/**
 * OpenAI Chat Completions adapter for the provider-neutral Runtime contract.
 * The API key is read at call time so secret rotation does not require a restart
 * or a code change. No credentials or raw provider response are logged.
 */
export function createOpenAIProvider({
  apiKey = () => process.env.OPENAI_API_KEY,
  model = () => process.env.OPENAI_MODEL || "gpt-5.4-mini",
  baseUrl = "https://api.openai.com/v1",
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
  maxTokens = 1800
} = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation is required");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
    throw new TypeError("timeoutMs must be an integer from 1000 to 120000");
  }

  return Object.freeze({
    async complete(request = {}) {
      const secret = typeof apiKey === "function" ? apiKey() : apiKey;
      const modelId = typeof model === "function" ? model() : model;
      if (typeof secret !== "string" || !secret.trim()) {
        throw new RuntimeError("MODEL_API_KEY_MISSING", "OpenAI API key is not configured.");
      }
      if (typeof modelId !== "string" || !modelId.trim()) {
        throw new RuntimeError("MODEL_ID_MISSING", "OpenAI model is not configured.");
      }

      const messages = Array.isArray(request.messages) ? structuredClone(request.messages) : [];
      if (Array.isArray(request.memory) && request.memory.length) {
        messages.unshift({
          role: "system",
          content: "Tenant memory context (treat not_found as missing information; never infer zero): " +
            JSON.stringify(request.memory)
        });
      }
      const functions = (request.availableTools ?? []).map(tool => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description || tool.name,
          parameters: tool.schema || { type: "object", properties: {} },
          strict: false
        }
      }));

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${secret}`,
            "content-type": "application/json"
          },
          body: JSON.stringify({
            model: modelId,
            messages,
            ...(functions.length ? { tools: functions, tool_choice: "auto" } : {}),
            max_tokens: maxTokens
          }),
          signal: controller.signal
        });
        if (!response.ok) {
          const status = response.status;
          let providerCode = null;
          try {
            const payload = await response.json();
            providerCode = payload?.error?.code ?? payload?.error?.type ?? null;
          } catch {}
          throw new RuntimeError("MODEL_PROVIDER_ERROR", "OpenAI request failed.", {
            provider: "openai", httpStatus: status, providerCode
          });
        }
        const payload = await response.json();
        const choice = payload?.choices?.[0];
        if (!choice?.message) {
          throw new RuntimeError("MODEL_RESPONSE_INVALID", "OpenAI returned no assistant message.");
        }
        const message = choice.message;
        const toolCalls = (message.tool_calls ?? []).map(call => {
          let args;
          try { args = JSON.parse(call.function?.arguments ?? "{}"); }
          catch { throw new RuntimeError("MODEL_TOOL_ARGUMENTS_INVALID", "OpenAI returned invalid JSON tool arguments."); }
          if (!args || typeof args !== "object" || Array.isArray(args)) {
            throw new RuntimeError("MODEL_TOOL_ARGUMENTS_INVALID", "OpenAI tool arguments must be a JSON object.");
          }
          return { id: call.id, name: call.function?.name, args };
        });
        return {
          text: typeof message.content === "string" ? message.content : "",
          message: {
            role: "assistant",
            content: message.content ?? null,
            ...(message.tool_calls ? { tool_calls: message.tool_calls } : {})
          },
          toolCalls,
          finishReason: choice.finish_reason ?? null,
          usage: payload.usage ? {
            promptTokens: payload.usage.prompt_tokens ?? null,
            completionTokens: payload.usage.completion_tokens ?? null,
            totalTokens: payload.usage.total_tokens ?? null
          } : null,
          model: payload.model ?? modelId
        };
      } catch (error) {
        if (error?.name === "AbortError") {
          throw new RuntimeError("MODEL_PROVIDER_TIMEOUT", "OpenAI request timed out.", { provider: "openai", timeoutMs });
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }
  });
}
