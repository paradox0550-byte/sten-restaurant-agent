import { timingSafeEqual, randomUUID } from "node:crypto";
import { verifyNeonAuthToken, resolveNeonAuthMembership } from "./neon-auth.js";
import { buildExpertAnalysis } from "../intelligence/engine.js";
import { PostgresTenantMemory } from "../runtime/postgres-memory.js";
import { PostgresAuditSink } from "../runtime/postgres-audit.js";
import { createTenantScopedPool } from "../runtime/tenant-scoped-pool.js";
import { handleYouGileRequest } from "./yougile-handler.js";
import { handleYouGileMcp } from "./yougile-mcp-handler.js";
import { ProviderRegistry, ToolRegistry, createStenRuntime, PostgresApprovalStore } from "../runtime/index.js";
import { createOpenAIProvider } from "../runtime/openai-provider.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "https://app.dumrauf.online",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "Authorization, Content-Type",
    "vary": "Origin"
  }
});

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBearer(request) {
  const value = request.headers.get("authorization") ?? "";
  const match = /^Bearer (\S+)$/.exec(value);
  return match?.[1] ?? "";
}

async function readJson(request, maxBytes = 1_000_000) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw Object.assign(new Error("Request body is too large"), { status: 413, code: "BODY_TOO_LARGE" });
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) throw Object.assign(new Error("Request body is too large"), { status: 413, code: "BODY_TOO_LARGE" });
  try { return JSON.parse(raw); }
  catch { throw Object.assign(new Error("Request body must be valid JSON"), { status: 400, code: "INVALID_JSON" }); }
}

function roleAtLeast(role, minimum) {
  const rank = { viewer: 0, analyst: 1, manager: 2, admin: 3, owner: 4, service: 5 };
  return (rank[role] ?? -1) >= (rank[minimum] ?? 99);
}

function validKey(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 160 && !/[\u0000-\u001f]/.test(value);
}

function validateAgentInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "JSON object required";
  if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 50) return "messages must contain 1 to 50 entries";
  for (const message of body.messages) {
    if (!message || typeof message !== "object" || !["user", "assistant"].includes(message.role) || typeof message.content !== "string" || !message.content.trim() || message.content.length > 12000) {
      return "each message must have role user or assistant and non-empty text content of at most 12000 characters";
    }
  }
  if (body.maxSteps !== undefined && (!Number.isInteger(body.maxSteps) || body.maxSteps < 1 || body.maxSteps > 8)) return "maxSteps must be an integer from 1 to 8";
  return null;
}

function validateAnalysisInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "JSON object required";
  if (typeof body.query !== "string" || !body.query.trim() || body.query.length > 4000) return "query must be a non-empty string of at most 4000 characters";
  for (const key of ["profile", "registry", "providedInputs", "varianceActionRules", "payrollOptions"]) {
    if (body[key] !== undefined && (!body[key] || typeof body[key] !== "object" || Array.isArray(body[key]))) return key + " must be an object";
  }
  for (const key of ["knowledge", "proofs", "requiredInputs", "facts", "hypotheses", "causalLinks", "decisionScenarios", "requiredFinancialMetrics", "payrollRows", "actions"]) {
    if (body[key] !== undefined && !Array.isArray(body[key])) return key + " must be an array";
  }
  return null;
}

export function createDumraufApiHandler({ pool, env = process.env, clock = () => new Date().toISOString(), openAIProviderFactory = createOpenAIProvider } = {}) {
  return async function handler(request) {
    let traceId = null;
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      allow: "GET, POST, OPTIONS",
      "access-control-allow-origin": "https://app.dumrauf.online",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "Authorization, Content-Type",
      "access-control-max-age": "600",
      vary: "Origin"
    } });
    if (!["GET", "POST"].includes(request.method)) return json({ error: "method_not_allowed" }, 405);
    if (!pool) return json({ error: "database_not_configured" }, 503);

    const bearer = readBearer(request);
    let authContext = null;
    if (env.DUMRAUF_API_TOKEN && env.DUMRAUF_TENANT_ID && safeEqual(bearer, env.DUMRAUF_API_TOKEN)) {
      authContext = { tenantId: env.DUMRAUF_TENANT_ID, actor: "api-token", role: "service" };
    } else {
      try {
        const claims = await verifyNeonAuthToken(bearer, env);
        const membership = await resolveNeonAuthMembership({ pool, authUserId: claims.sub });
        if (!membership) return json({ error: "tenant_membership_required" }, 403);
        authContext = { tenantId: membership.tenant_id, actor: claims.sub, role: membership.role, organizationName: membership.organization_name };
      } catch {
        return json({ error: "unauthorized" }, 401);
      }
    }

    const tenantId = authContext.tenantId;
    const tenantPool = createTenantScopedPool({ pool, getTenantId: () => tenantId });
    const memory = new PostgresTenantMemory({ pool: tenantPool });
    const audit = new PostgresAuditSink({ pool: tenantPool });
    const actor = authContext.actor;
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const minimumRole = path === "/mcp" || path.startsWith("/v1/yougile/") ? "manager"
      : request.method === "POST" && (path === "/v1/memory" || path === "/v1/core/analyze") ? "analyst"
      : "viewer";
    if (!roleAtLeast(authContext.role, minimumRole)) return json({ error: "forbidden", requiredRole: minimumRole }, 403);

    try {
      if (path === "/mcp") return await handleYouGileMcp({ request, tenantId, env, pool: tenantPool, clock });
      if (path.startsWith("/v1/yougile/")) {
        return await handleYouGileRequest({ request, path, url, tenantId, env, pool: tenantPool, clock });
      }

      if (request.method === "GET" && path === "/v1/me") {
        return json({
          status: "ok",
          user: { id: actor },
          organization: { id: tenantId, name: authContext.organizationName ?? null },
          membership: { role: authContext.role, status: "active" }
        });
      }

      if (request.method === "GET" && path === "/v1/health") {
        const result = await tenantPool.query("SELECT current_database() AS database, current_timestamp AS checked_at");
        return json({ status: "ok", service: "dumrauf-api", core: "available", database: result.rows[0]?.database ?? null, checkedAt: result.rows[0]?.checked_at ?? clock() });
      }

      if (request.method === "POST" && path === "/v1/agent/run") {
        const body = await readJson(request);
        const invalid = validateAgentInput(body);
        if (invalid) return json({ error: "invalid_agent_request", message: invalid }, 400);
        if (!env.OPENAI_API_KEY) return json({ error: "provider_not_configured" }, 503);

        traceId = randomUUID();
        const runtimeAudit = {
          write(event) {
            return audit.write({
              ...event,
              actor,
              metadata: { ...(event.metadata ?? {}), trace_id: traceId }
            });
          }
        };
        const providers = new ProviderRegistry().register("openai", openAIProviderFactory({
          apiKey: env.OPENAI_API_KEY,
          model: env.OPENAI_MODEL
        }));
        const tools = new ToolRegistry().register({
          name: "memory.read",
          description: "Read a saved fact from this authenticated organization's persistent memory. Use when prior context may contain the answer.",
          approval: "not_required",
          schema: {
            type: "object",
            required: ["namespace", "key"],
            additionalProperties: false,
            properties: {
              namespace: { type: "string", minLength: 1, maxLength: 160 },
              key: { type: "string", minLength: 1, maxLength: 160 }
            }
          },
          execute: ({ namespace, key, tenantId: toolTenantId }) => {
            if (!validKey(namespace) || !validKey(key)) {
              throw Object.assign(new Error("namespace and key must be non-empty strings of at most 160 characters"), { code: "INVALID_MEMORY_KEY" });
            }
            return memory.get({ tenantId: toolTenantId, namespace, key });
          }
        });
        const runtime = createStenRuntime({
          providers,
          tools,
          memory,
          audit: runtimeAudit,
          approvalStore: new PostgresApprovalStore({ pool: tenantPool }),
          clock
        });
        const permissions = ["memory.read"];
        await runtimeAudit.write({
          tenantId, type: "agent.requested", at: clock(), outcome: "started",
          metadata: { trace_id: traceId, messageCount: body.messages.length, maxSteps: body.maxSteps ?? 8 }
        });
        const result = await runtime.runAgent({
          tenantId,
          providerId: "openai",
          messages: body.messages,
          permissions,
          maxSteps: body.maxSteps ?? 8
        });
        return json({ ...result, trace_id: traceId });
      }

      if (request.method === "GET" && path === "/v1/memory") {
        const namespace = url.searchParams.get("namespace");
        const key = url.searchParams.get("key");
        if (!validKey(namespace) || !validKey(key)) return json({ error: "invalid_memory_query" }, 400);
        return json(await memory.get({ tenantId, namespace, key }));
      }

      if (request.method === "POST" && path === "/v1/memory") {
        const body = await readJson(request);
        if (!validKey(body?.namespace) || !validKey(body?.key) || body.value === undefined) return json({ error: "invalid_memory_payload" }, 400);
        const result = await memory.set({ tenantId, namespace: body.namespace, key: body.key, value: body.value });
        await audit.write({ tenantId, type: "memory.write", at: clock(), actor, outcome: "success", metadata: { namespace: body.namespace, key: body.key } });
        return json(result, 201);
      }

      if (request.method === "GET" && path === "/v1/audit") {
        const requested = Number(url.searchParams.get("limit") ?? 100);
        if (!Number.isInteger(requested) || requested < 1 || requested > 100) return json({ error: "invalid_limit" }, 400);
        return json({ events: await audit.list({ tenantId, limit: requested }) });
      }

      if (request.method === "POST" && path === "/v1/core/analyze") {
        const body = await readJson(request);
        const invalid = validateAnalysisInput(body);
        if (invalid) return json({ error: "invalid_analysis_request", message: invalid }, 400);
        const analysis = buildExpertAnalysis(body);
        await audit.write({
          tenantId, type: "core.analysis", at: clock(), actor,
          outcome: analysis.status, metadata: { queryLength: body.query.length, readiness: analysis.readiness, retrievedKnowledgeCount: analysis.integrity.retrievedKnowledgeCount }
        });
        return json({ status: analysis.status, analysis });
      }

      return json({ error: "not_found" }, 404);
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      if (status >= 500) {
        try { await audit.write({ tenantId, type: "api.error", at: clock(), actor, outcome: "error", metadata: { code: error?.code ?? "INTERNAL_ERROR", ...(traceId ? { trace_id: traceId } : {}) } }); } catch {}
      }
      return json({ error: error?.code ?? "internal_error", ...(status < 500 ? { message: error.message } : {}) }, status);
    }
  };
}
