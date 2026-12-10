import { createHash } from "node:crypto";
import { RuntimeError, requireTenantId } from "./errors.js";
import { InMemoryApprovalStore } from "./approval-store.js";

function stableJson(value) {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
function approvalFingerprint(request) {
  return createHash("sha256").update(stableJson(request)).digest("hex");
}
function validateRunInput({ messages, toolCalls, memoryReads, approvedToolCalls, permissions, maxSteps }) {
  if (!Array.isArray(messages) || !Array.isArray(toolCalls) || !Array.isArray(memoryReads) || !Array.isArray(approvedToolCalls) || !Array.isArray(permissions)) {
    throw new RuntimeError("INVALID_REQUEST", "messages, toolCalls, memoryReads, approvedToolCalls and permissions must be arrays.");
  }
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 20) throw new RuntimeError("INVALID_MAX_STEPS", "maxSteps must be an integer from 1 to 20.");
}
function callId(call) {
  return typeof call?.id === "string" && call.id.trim() ? call.id : null;
}
function validateAgentToolCalls(calls) {
  if (calls.length > 10) throw new RuntimeError("PROVIDER_TOOL_BATCH_LIMIT", "A provider turn may contain at most 10 tool calls.");
  const ids = new Set();
  for (const call of calls) {
    if (!callId(call) || typeof call.name !== "string" || !call.name.trim() ||
        !call.args || typeof call.args !== "object" || Array.isArray(call.args)) {
      throw new RuntimeError("PROVIDER_TOOL_CALL_INVALID", "Each agent tool call requires a stable id, tool name and object args.");
    }
    if (ids.has(call.id)) throw new RuntimeError("PROVIDER_TOOL_CALL_ID_DUPLICATE", "Tool call IDs must be unique within a provider turn.");
    ids.add(call.id);
  }
}

/** Provider-neutral runtime. The host injects all I/O adapters and trusted permissions. */
export function createStenRuntime({ providers, tools, memory, audit, approvalStore = new InMemoryApprovalStore(), clock = () => new Date().toISOString() } = {}) {
  if (!providers || !tools || !memory || !audit || !approvalStore || typeof approvalStore.consume !== "function") {
    throw new RuntimeError("RUNTIME_DEPENDENCIES_REQUIRED", "providers, tools, memory, audit and an approvalStore adapter are required.");
  }

  async function loadMemory(tenantId, memoryReads) {
    const context = [];
    for (const item of memoryReads) context.push(await memory.get({ ...item, tenantId }));
    return context;
  }

  async function executeCalls({ tenantId, toolCalls, permissions, approvedToolCalls, actor = null, traceId = null }) {
    const results = [];
    const descriptions = tools.describe();
    for (const call of toolCalls) {
      const id = callId(call);
      const request = { callId: id, toolName: call?.name ?? null, tenantId, args: structuredClone(call?.args ?? {}) };
      const descriptor = descriptions.find(tool => tool.name === call?.name);
      const approvalRequired = descriptor?.requiresApproval === true;
      const approved = approvalRequired && approvedToolCalls.some(item =>
        item && item.callId === request.callId && item.toolName === request.toolName &&
        item.tenantId === tenantId && stableJson(item.args ?? {}) === stableJson(request.args)
      );
      let result;
      try {
        if (approved) {
          if (typeof tools.validateCall !== "function") throw new RuntimeError("TOOL_VALIDATOR_REQUIRED", "Approval-gated tools require a registry with validateCall().");
          tools.validateCall({ ...call, callId: id, tenantId, permissions });
          const consumed = await approvalStore.consume({ tenantId, fingerprint: approvalFingerprint(request) });
          if (!consumed) {
            results.push({ id, name: call.name, status: "error", error: { code: "TOOL_APPROVAL_REPLAYED", message: "This approval has already been consumed; request a new approval." } });
            await audit.write({ tenantId, actor, type: "tool.approval_replayed", at: clock(), outcome: "error", metadata: { tool: call.name, callId: id, trace_id: traceId } });
            continue;
          }
        }
        result = await tools.execute({ ...call, callId: id, tenantId, permissions, approved });
      } catch (error) {
        const awaitingApproval = error.code === "TOOL_APPROVAL_REQUIRED";
        const status = awaitingApproval ? "awaiting_approval" : "error";
        results.push({
          id, name: call?.name ?? null, status,
          error: { code: error.code ?? "TOOL_EXECUTION_FAILED", message: error.message },
          ...(awaitingApproval ? { approvalRequest: request } : {})
        });
        await audit.write({ tenantId, actor, type: awaitingApproval ? "tool.approval_required" : "tool.execution", at: clock(), outcome: status, metadata: { tool: call?.name ?? null, callId: id, code: error.code ?? "TOOL_EXECUTION_FAILED", trace_id: traceId } });
        continue;
      }
      // Keep audit failures outside the tool-execution catch: a side effect may already have happened.
      results.push({ id, name: call.name, status: "success", result });
      await audit.write({ tenantId, actor, type: "tool.execution", at: clock(), outcome: "success", metadata: { tool: call.name, callId: id, approved, trace_id: traceId } });
    }
    return results;
  }

  async function run({ tenantId, providerId, messages = [], toolCalls = [], permissions = [], approvedToolCalls = [], memoryReads = [], maxSteps = 8 } = {}) {
    const tenant = requireTenantId(tenantId);
    validateRunInput({ messages, toolCalls, memoryReads, approvedToolCalls, permissions, maxSteps });
    const provider = providers.get(providerId);
    const memoryContext = await loadMemory(tenant, memoryReads);
    const toolResults = await executeCalls({ tenantId: tenant, toolCalls, permissions, approvedToolCalls });
    const response = await provider.complete({ tenantId: tenant, messages: structuredClone(messages), memory: memoryContext, toolResults, availableTools: tools.describe() });
    await audit.write({ tenantId: tenant, type: "provider.completion", at: clock(), outcome: "success", metadata: { provider: providerId, toolCount: toolCalls.length } });
    const status = toolResults.some(item => item.status === "awaiting_approval") ? "awaiting_approval"
      : toolResults.some(item => item.status === "error") ? "needs_attention" : "completed";
    return { status, providerId, memory: memoryContext, toolResults, response };
  }

  async function runAgent({ tenantId, providerId, messages = [], permissions = [], approvedToolCalls = [], pendingToolCalls = [], memoryReads = [], maxSteps = 8, traceId = null, actor = null } = {}) {
    const tenant = requireTenantId(tenantId);
    validateRunInput({ messages, toolCalls: pendingToolCalls, memoryReads, approvedToolCalls, permissions, maxSteps });
    validateAgentToolCalls(pendingToolCalls);
    const provider = providers.get(providerId);
    const transcript = structuredClone(messages);
    const memoryContext = await loadMemory(tenant, memoryReads);
    let totalToolCalls = 0;
    const allToolResults = [];
    let lastResponse = null;
    await audit.write({ tenantId: tenant, actor, type: "agent.request_received", at: clock(), outcome: "started", metadata: { trace_id: traceId, provider: providerId, message_count: transcript.length, permission_count: permissions.length } });

    // Resume a human-approved action before asking the model to plan another step.
    if (pendingToolCalls.length) {
      const resumed = await executeCalls({ tenantId: tenant, toolCalls: pendingToolCalls, permissions, approvedToolCalls, actor, traceId });
      totalToolCalls += pendingToolCalls.length;
      allToolResults.push(...resumed);
      const pending = resumed.filter(item => item.status === "awaiting_approval");
      if (pending.length) {
        const pendingIds = new Set(pending.map(item => item.id));
        return {
          status: "awaiting_approval", providerId, steps: 0, memory: memoryContext,
          toolResults: allToolResults, pendingToolCalls: pendingToolCalls.filter(call => pendingIds.has(callId(call))),
          approvalRequests: pending.map(item => item.approvalRequest), resumeMessages: transcript, response: null
        };
      }
      transcript.push({ role: "tool", content: JSON.stringify(resumed) });
      if (resumed.some(item => item.status === "error")) return { status: "needs_attention", providerId, steps: 0, memory: memoryContext, toolResults: allToolResults, response: null };
    }

    for (let step = 1; step <= maxSteps; step += 1) {
      await audit.write({ tenantId: tenant, actor, type: "agent.model.request", at: clock(), outcome: "started", metadata: { trace_id: traceId, provider: providerId, step, max_steps: maxSteps } });
      try {
        lastResponse = await provider.complete({ tenantId: tenant, messages: structuredClone(transcript), memory: memoryContext, availableTools: tools.describe(), step, maxSteps });
      } catch (error) {
        await audit.write({ tenantId: tenant, actor, type: "agent.model.error", at: clock(), outcome: "error", metadata: { trace_id: traceId, provider: providerId, step, code: error?.code ?? "MODEL_REQUEST_FAILED", provider_http_status: error?.details?.httpStatus ?? null, provider_error_code: error?.details?.providerCode ?? null } });
        throw error;
      }
      const generatedCalls = lastResponse?.toolCalls ?? lastResponse?.tool_calls ?? [];
      if (!Array.isArray(generatedCalls)) throw new RuntimeError("PROVIDER_TOOL_CALLS_INVALID", "Provider toolCalls must be an array.");
      validateAgentToolCalls(generatedCalls);
      await audit.write({ tenantId: tenant, actor, type: "agent.model.response", at: clock(), outcome: "received", metadata: { trace_id: traceId, provider: providerId, step, tool_call_count: generatedCalls.length, has_text: typeof lastResponse?.text === "string" && lastResponse.text.length > 0 } });
      for (const call of generatedCalls) {
        await audit.write({ tenantId: tenant, actor, type: "agent.tool_call_proposed", at: clock(), outcome: "proposed_by_model", metadata: { trace_id: traceId, provider: providerId, step, tool: call.name, call_id: call.id, argument_keys: Object.keys(call.args ?? {}) } });
      }
      if (generatedCalls.length === 0) {
        await audit.write({ tenantId: tenant, actor, type: "agent.completed", at: clock(), outcome: "success", metadata: { provider: providerId, steps: step, toolCount: totalToolCalls, trace_id: traceId } });
        return { status: "completed", providerId, steps: step, memory: memoryContext, toolResults: allToolResults, response: lastResponse };
      }
      if (totalToolCalls + generatedCalls.length > 40) {
        await audit.write({ tenantId: tenant, actor, type: "agent.tool_call_limit_reached", at: clock(), outcome: "needs_attention", metadata: { provider: providerId, limit: 40, attemptedTotal: totalToolCalls + generatedCalls.length, trace_id: traceId } });
        return { status: "max_tool_calls_reached", providerId, steps: step, memory: memoryContext, toolResults: allToolResults, response: lastResponse };
      }
      totalToolCalls += generatedCalls.length;
      transcript.push(lastResponse.message && typeof lastResponse.message === "object"
        ? structuredClone(lastResponse.message)
        : { role: "assistant", content: typeof lastResponse.text === "string" ? lastResponse.text : "" });
      const results = await executeCalls({ tenantId: tenant, toolCalls: generatedCalls, permissions, approvedToolCalls, actor, traceId });
      allToolResults.push(...results);
      const pending = results.filter(item => item.status === "awaiting_approval");
      // Preserve provider-neutral tool results and OpenAI's required tool_call_id association.
      for (const result of results) {
        transcript.push({ role: "tool", tool_call_id: result.id, name: result.name, content: JSON.stringify(result) });
      }
      if (pending.length) {
        await audit.write({ tenantId: tenant, actor, type: "agent.paused_for_approval", at: clock(), outcome: "awaiting_approval", metadata: { provider: providerId, step, pendingCount: pending.length, trace_id: traceId } });
        return {
          status: "awaiting_approval", providerId, steps: step, memory: memoryContext,
          toolResults: allToolResults, pendingToolCalls: generatedCalls.filter(call => pending.some(item => item.id === callId(call))),
          approvalRequests: pending.map(item => item.approvalRequest), resumeMessages: transcript, response: lastResponse
        };
      }
      if (results.some(item => item.status === "error")) {
        return { status: "needs_attention", providerId, steps: step, memory: memoryContext, toolResults: allToolResults, response: lastResponse };
      }
    }
    await audit.write({ tenantId: tenant, actor, type: "agent.step_limit_reached", at: clock(), outcome: "needs_attention", metadata: { provider: providerId, maxSteps, toolCount: totalToolCalls, trace_id: traceId } });
    return { status: "max_steps_reached", providerId, steps: maxSteps, memory: memoryContext, toolResults: allToolResults, response: lastResponse };
  }

  return Object.freeze({
    run,
    runAgent,
    async readMemory({ tenantId, namespace, key }) { return memory.get({ tenantId: requireTenantId(tenantId), namespace, key }); },
    async writeMemory({ tenantId, namespace, key, value }) {
      const tenant = requireTenantId(tenantId);
      const result = await memory.set({ tenantId: tenant, namespace, key, value });
      await audit.write({ tenantId: tenant, type: "memory.write", at: clock(), outcome: "success", metadata: { namespace, key } });
      return result;
    }
  });
}