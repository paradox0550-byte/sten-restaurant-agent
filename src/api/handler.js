import {createConnectRuntime} from "../integrations/connect-runtime.js";
import {handleChatgptAccess} from "./chatgpt-access.js";
import {handleReplyConsent} from "../integrations/telegram/task-reply-storage.js";
import {handleDelegatedMcp,handleMcpLinkAdmin} from "./mcp-delegated-link.js";
import {hasBusinessReadScope} from "./dumich-mcp-business.js";
import {handleBusinessRequest} from "./business-handler.js";
import {handleYandexRuntime,resolveYandexSession} from "./yandex-runtime.js";
import {secureDevHealth} from "../integrations/secure-dev-health.js";
import {handleNotifyRequest} from "../integrations/connect-notifications.js";
import {connectedTelegramWebhook} from "../integrations/connect-telegram.js";
import {handleConnectRequest} from "./connect-handler.js";
import {handleIikoFinance} from "./iiko-finance-handler.js";
import {telegramWebhook,telegramAdmin} from "./telegram-handler.js";
import {createIntegrationHub} from "../core/integration-hub.js";
import {createOrganizationRepository} from "../core/postgres-organization-repository.js";
import {handleTaskBoardRequest} from "./task-board-handler.js";
import {handleDocumentRequest} from "./document-handler.js";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { verifyNeonAuthToken, resolveNeonAuthMembership } from "./neon-auth.js";
import { buildExpertAnalysis } from "../intelligence/engine.js";
import { selectKnowledge, knowledgeSummary } from "../retrieval/knowledge-core.js";
import { PostgresTenantMemory } from "../runtime/postgres-memory.js";
import { PostgresAuditSink } from "../runtime/postgres-audit.js";
import { ProviderRegistry, ToolRegistry, createPostgresStenRuntime, createOpenAIProvider } from "../runtime/index.js";
import { createTenantScopedPool } from "../runtime/tenant-scoped-pool.js";
import { handleDumichMcp } from "./dumich-mcp-handler.js";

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
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw Object.assign(new Error("Request body is too large"), { status: 413, code: "BODY_TOO_LARGE" });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks, size).toString("utf8");
  if (Buffer.byteLength(raw, "utf8") > maxBytes) throw Object.assign(new Error("Request body is too large"), { status: 413, code: "BODY_TOO_LARGE" });
  try { return JSON.parse(raw); }
  catch { throw Object.assign(new Error("Request body must be valid JSON"), { status: 400, code: "INVALID_JSON" }); }
}

function toolPermissionsForRole(role) {
  // The membership role is read from the server-owned Neon mapping table.
  // Keep the grant set explicit and least-privilege; request JSON cannot add permissions.
  const grants = {
    viewer: ["memory.read"],
    analyst: ["memory.read"],
    manager: ["memory.read"],
    admin: ["memory.read","marketing.history.read"],
    owner: ["memory.read","marketing.history.read"],
    service: ["memory.read"]
  };
  return Object.hasOwn(grants, role) ? [...grants[role]] : [];
}

function roleAtLeast(role, minimum) {
  const rank = { viewer: 0, analyst: 1, manager: 2, admin: 3, owner: 4, service: 5 };
  return Object.hasOwn(rank, role) && Object.hasOwn(rank, minimum) && rank[role] >= rank[minimum];
}

function validKey(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 160 && !/[\u0000-\u001f]/.test(value);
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

export function createDumraufApiHandler({ pool, env = process.env, clock = () => new Date().toISOString(), openAIProviderFactory = createOpenAIProvider, knowledgeCore = null } = {}) {
  return async function handler(request) {
    let activeTraceId = null;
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

    const incomingPath=new URL(request.url).pathname;
    if(incomingPath.replace(/\/+$/,"")==="/mcp"&&env.DUMICH_MCP_EXTERNAL_ISSUER_ENABLED==="true")return handleDelegatedMcp({request,pool,env,clock});
    if(incomingPath.startsWith("/oauth/yandex/"))return handleYandexRuntime({request,pool,env,json,readJson});
    const connectedWebhook=/^\/webhooks\/telegram\/([0-9a-f-]{36})$/.exec(incomingPath);
    if(connectedWebhook)return connectedTelegramWebhook({request,pool,env,json,readJson,id:connectedWebhook[1]});
    if(incomingPath==="/webhooks/telegram"){
      if(env.DUMICH_CONNECT_ENABLED==="true"&&env.DUMICH_CONNECT_TELEGRAM_ENABLED==="true")return json({error:"legacy_webhook_disabled"},503);
      return telegramWebhook({request,pool,env,json,readJson});
    }
    const chatgptAccessPath=/^\/v1\/chatgpt\/access(?:\/|$)/.test(incomingPath);
    const businessPath=/^\/v1\/business(?:\/|$)/.test(new URL(request.url).pathname);
    const telegramPath=/^\/v1\/telegram(?:\/|$)/.test(new URL(request.url).pathname);
    const authorizationHeader = request.headers.get("authorization") ?? "";
    const bearer = readBearer(request);
    const iikoPath=/^\/v1\/finance\/iiko(?:\/|$)/.test(new URL(request.url).pathname);
    const hubPath = /^\/v1\/integrations(?:\/|$)/.test(new URL(request.url).pathname);
    const orgPath = /^\/v1\/organization(?:\/|$)/.test(new URL(request.url).pathname);
    const boardPath = /^\/v1\/task-boards(?:\/|$)/.test(new URL(request.url).pathname);
    const documentPath = /^\/v1\/documents(?:\/|$)/.test(new URL(request.url).pathname);
    let authContext = null;
    let mcpBusinessAuthorized=false;
    if (env.DUMRAUF_API_TOKEN && env.DUMRAUF_TENANT_ID && safeEqual(bearer, env.DUMRAUF_API_TOKEN)) {
      if (documentPath || boardPath || orgPath || hubPath || telegramPath || iikoPath || businessPath || chatgptAccessPath) return json({error:"INVALID_TOKEN_AUDIENCE"},401);
      authContext = { tenantId: env.DUMRAUF_TENANT_ID, actor: "api-token", role: "service" };
    } else {
      if (!authorizationHeader.startsWith("Bearer ") || !bearer) {
        console.warn("[DUMICH_AUTH]", JSON.stringify({ event: "auth_rejected", stage: "authorization_header", code: "BEARER_TOKEN_MISSING", hasAuthorizationHeader: Boolean(authorizationHeader), hasBearerPrefix: authorizationHeader.startsWith("Bearer ") }));
        return json({ error: "bearer_token_missing", message: "Authorization: Bearer token is required" }, 401);
      }
      let claims;
      try {
        const isMcp = new URL(request.url).pathname.replace(/\/+$/, "") === "/mcp";
        const oauth = isMcp && env.DUMICH_MCP_RESOURCE_URL ? {
          issuer: env.DUMICH_MCP_AUTHORIZATION_SERVER,
          audience: env.DUMICH_MCP_RESOURCE_URL
        } : null;
        if(bearer.startsWith("dy1.")){
          if(isMcp||!incomingPath.startsWith("/v1/"))return json({error:"INVALID_TOKEN_AUDIENCE"},401);
          const sub=await resolveYandexSession({pool,env,token:bearer});
          if(!sub)return json({error:"invalid_yandex_session"},401);
          claims={sub,aud:"dumich-core"};
        }else claims = await verifyNeonAuthToken(bearer, env, oauth);
      } catch (error) {
        const code = error?.code ?? "JWT_VERIFICATION_FAILED";
        console.warn("[DUMICH_AUTH]", JSON.stringify({ event: "auth_rejected", stage: error?.stage ?? "token_verification", code, httpStatus: error?.httpStatus ?? null, kid: error?.kid ?? null }));
        return json({ error: code.toLowerCase(), message: error?.message ?? "Token verification failed" }, 401);
      }
      // OAuth resource tokens must never authorize the general application API.
      const mcpResource = env.DUMICH_MCP_RESOURCE_URL;
      if (mcpResource) {
        const isMcp = new URL(request.url).pathname.replace(/\/+$/, "") === "/mcp";
        const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
        const forMcp = audiences.includes(mcpResource);
        if (isMcp !== forMcp) return json({error:"INVALID_TOKEN_AUDIENCE"},401);
      }
      if ((documentPath || boardPath || orgPath || hubPath || telegramPath || iikoPath || businessPath || chatgptAccessPath) && claims.aud !== "dumich-core") return json({error:"INVALID_TOKEN_AUDIENCE"},401);
      let membership;
      try {
        membership = await resolveNeonAuthMembership({ pool, authUserId: claims.sub });
      } catch (error) {
        console.error("[DUMICH_AUTH]", JSON.stringify({ event: "membership_lookup_failed", stage: "membership", code: error?.code ?? "MEMBERSHIP_QUERY_FAILED" }));
        return json({ error: "membership_lookup_failed", message: "Could not verify workspace membership" }, 503);
      }
      if (!membership) {
        console.warn("[DUMICH_AUTH]", JSON.stringify({ event: "auth_rejected", stage: "membership", code: "TENANT_MEMBERSHIP_REQUIRED" }));
        return json({ error: "tenant_membership_required", message: "User is authenticated but has no active tenant membership" }, 403);
      }
      console.info("[DUMICH_AUTH]", JSON.stringify({ event: "auth_accepted", stage: "membership", role: membership.role, membershipActive: true }));
      authContext = { tenantId: membership.tenant_id, actor: claims.sub, role: membership.role, organizationName: membership.organization_name };
      // Only a verified OAuth resource JWT carrying an explicit business read scope can enable new tools.
      mcpBusinessAuthorized= incomingPath.replace(/\/+$/, "") === "/mcp" && !!env.DUMICH_MCP_RESOURCE_URL && !!env.DUMICH_MCP_AUTHORIZATION_SERVER && hasBusinessReadScope(claims);
    }

    if (typeof authContext.tenantId !== "string" || !authContext.tenantId.trim() || typeof authContext.actor !== "string" || !authContext.actor.trim() || !roleAtLeast(authContext.role, "viewer")) return json({ error: "invalid_auth_context" }, 403);
    Object.freeze(authContext);
    const tenantId = authContext.tenantId;
    const tenantPool = createTenantScopedPool({ pool, getTenantId: () => tenantId });
    const memory = new PostgresTenantMemory({ pool: tenantPool });
    const audit = new PostgresAuditSink({ pool: tenantPool });
    const actor = authContext.actor;
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const minimumRole = path === "/mcp" ? "manager"
      : request.method === "POST" && (path === "/v1/memory" || path === "/v1/core/analyze") ? "analyst"
      : "viewer";
    if (!roleAtLeast(authContext.role, minimumRole)) return json({ error: "forbidden", requiredRole: minimumRole }, 403);

    try {
      if(incomingPath==="/v1/chatgpt/access/link")return await handleMcpLinkAdmin({request,pool,actor:{id:actor,tenantId,role:authContext.role},env,json,readJson});
      if(chatgptAccessPath)return await handleChatgptAccess({request,path,pool,actor:{id:actor,tenantId,role:authContext.role},env,json,readJson});
      if(businessPath)return await handleBusinessRequest({request,path,pool,actor:{id:actor,tenantId,role:authContext.role},env,json,readJson});
      if(iikoPath)return await handleIikoFinance({request,path,pool,actor:{id:actor,tenantId,role:authContext.role},env,json,readJson});
      if(path==="/v1/telegram/reply-consent")return await handleReplyConsent({request,pool,actor:{id:actor,tenantId,role:authContext.role},env,json,readJson});
      if(telegramPath&&(path==="/v1/telegram/notifications"||path.startsWith("/v1/telegram/notifications/")))return await handleNotifyRequest({request,path,pool,actor:{id:actor,tenantId,role:authContext.role},env,json,readJson});
      if(telegramPath){if(env.DUMICH_TELEGRAM_ENABLED!=="true")return json({error:"feature_disabled"},503);return await telegramAdmin({request,path,pool,actor:{id:actor,tenantId,role:authContext.role},json,readJson,connected:env.DUMICH_CONNECT_ENABLED==="true"&&env.DUMICH_CONNECT_TELEGRAM_ENABLED==="true",dispatch:env.DUMICH_DEPLOYMENT_ENV==="dev"&&env.DUMICH_TELEGRAM_MULTI_CHAT_ENABLED==="true"&&env.DUMICH_TELEGRAM_DISPATCH_ENABLED==="true",externalTasks:env.DUMICH_DEPLOYMENT_ENV==="dev"&&env.DUMICH_TELEGRAM_EXTERNAL_TASKS_ENABLED==="true"});}
      if(hubPath){
        if(path==="/v1/integrations/connections"||path.startsWith("/v1/integrations/connections/"))return await handleConnectRequest({request,path,pool,actor:{id:actor,tenantId,role:authContext.role},env,json,readJson});
        if(env.DUMICH_INTEGRATION_HUB_ENABLED!=="true")return json({error:"feature_disabled"},503);
        const hub=createIntegrationHub({pool,actor:{id:actor,tenantId,role:authContext.role}});
        if(request.method==="GET"&&path==="/v1/integrations")return json(await hub.list());
        if(request.method==="POST"&&path==="/v1/integrations/preferences"){const b=await readJson(request,4096);return json(await hub.setPreference(b?.provider,b?.enabled));}
        return json({error:"not_found"},404);
      }
      if (orgPath) {
        if(env.DUMICH_ORGANIZATION_ENABLED!=="true")return json({error:"feature_disabled"},503);
        if(!["owner","admin"].includes(authContext.role))return json({error:"forbidden"},403);
        const registry=createOrganizationRepository({pool,actor:{id:actor,tenantId,role:authContext.role}});
        if(request.method==="GET"&&path==="/v1/organization")return json(await registry.list());
        const companyMatch=/^\/v1\/organization\/companies(?:\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$/i.exec(path);
        if(request.method==="POST"&&companyMatch){
          const b=await readJson(request,4096);
          if(!b||typeof b.name!=="string"||!b.name.trim()||b.name.trim().length>200)return json({error:"invalid_company"},400);
          try{return json(await registry.saveCompany({name:b.name.trim()},companyMatch[1]??null),companyMatch[1]?200:201);}
          catch(e){if(e.code==="42501")return json({error:"forbidden"},403);if(e.code==="23505")return json({error:"duplicate_company"},409);if(e.code==="23514")return json({error:"invalid_company"},400);throw e;}
        }
        const match=/^\/v1\/organization\/objects(?:\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$/i.exec(path);
        if(request.method!=="POST"||!match)return json({error:"not_found"},404);
        const b=await readJson(request,16384);
        if(!b||typeof b.name!=="string"||!b.name.trim()||b.name.trim().length>200||!["restaurant","cafe","bar","hotel","resort","sanatorium","foodservice","other"].includes(b.kind)||typeof b.timezone!=="string"||b.timezone.length>100||(Object.hasOwn(b,"companyId")&&b.companyId!==null&&(typeof b.companyId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.companyId)))||typeof b.active!=="boolean")return json({error:"invalid_object"},400);
        try{return json(await registry.save({...b,name:b.name.trim()},match[1]??null),match[1]?200:201);}
        catch(e){if(e.code==="42501")return json({error:"forbidden"},403);if(e.code==="22023"||e.code==="23514")return json({error:"invalid_object"},400);throw e;}
      }
      if (boardPath) {
        if (env.DUMICH_TASK_BOARDS_ENABLED !== "true") return json({error:"feature_disabled"},503);
        return await handleTaskBoardRequest({request,path,actor:{id:actor,tenantId,role:authContext.role},pool,json,dispatchEnabled:env.DUMICH_DEPLOYMENT_ENV==="dev"&&env.DUMICH_CONNECT_ENABLED==="true"&&env.DUMICH_CONNECT_TELEGRAM_ENABLED==="true"&&env.DUMICH_TELEGRAM_ENABLED==="true"&&env.DUMICH_TELEGRAM_MULTI_CHAT_ENABLED==="true"&&env.DUMICH_TELEGRAM_DISPATCH_ENABLED==="true"});
      }
      if (documentPath) return await handleDocumentRequest({request,path,actor:{id:actor,tenantId,role:authContext.role},pool:tenantPool,audit,clock,json});
      if (path === "/mcp") return await handleDumichMcp({ request, tenantId, actorId: actor, role:authContext.role,businessAuthorized:mcpBusinessAuthorized, env, pool: tenantPool, rawPool:pool,audit,clock });

      if (request.method === "GET" && path === "/v1/conversations") {
        const result = await tenantPool.query(
          `SELECT id, title, created_at, updated_at
             FROM dumich_conversations
            WHERE tenant_id = $1 AND actor_id = $2
            ORDER BY updated_at DESC LIMIT 100`,
          [tenantId, actor]
        );
        return json({ conversations: result.rows });
      }

      if (request.method === "POST" && path === "/v1/conversations") {
        const body = await readJson(request, 8_000);
        const title = typeof body?.title === "string" && body.title.trim()
          ? body.title.trim().slice(0, 160) : "Новый диалог";
        const result = await tenantPool.query(
          `INSERT INTO dumich_conversations (tenant_id, actor_id, title)
           VALUES ($1, $2, $3)
           RETURNING id, title, created_at, updated_at`,
          [tenantId, actor, title]
        );
        return json({ conversation: result.rows[0] }, 201);
      }

      const conversationMatch = /^\/v1\/conversations\/([0-9a-f-]{36})$/.exec(path);
      if (request.method === "GET" && conversationMatch) {
        const conversationId = conversationMatch[1];
        const conversation = await tenantPool.query(
          `SELECT id, title, created_at, updated_at FROM dumich_conversations
            WHERE id = $1 AND tenant_id = $2 AND actor_id = $3`,
          [conversationId, tenantId, actor]
        );
        if (!conversation.rows[0]) return json({ error: "conversation_not_found" }, 404);
        const messages = await tenantPool.query(
          `SELECT id, role, content, trace_id, created_at
             FROM dumich_conversation_messages
            WHERE conversation_id = $1 AND tenant_id = $2
            ORDER BY id ASC LIMIT 500`,
          [conversationId, tenantId]
        );
        return json({ conversation: conversation.rows[0], messages: messages.rows });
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
        const secureRuntime=env.DUMICH_DEPLOYMENT_ENV==="dev"&&env.DUMICH_SECURE_RUNTIME_HEALTH==="true"?await secureDevHealth({pool:tenantPool,env}):undefined;
        return json({ status: "ok", service: "dumrauf-api", core: "available", database: result.rows[0]?.database ?? null, checkedAt: result.rows[0]?.checked_at ?? clock(),...(secureRuntime?{secureRuntime}:{}),knowledgeCore:knowledgeCore?{status:"loaded",revision:knowledgeCore.revision,counts:knowledgeCore.counts}:{status:"unavailable"} });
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

      if (request.method === "POST" && path === "/v1/agent/run") {
        const traceId = randomUUID();
        activeTraceId = traceId;
        const permissions = toolPermissionsForRole(authContext.role);
        if (!permissions.includes("memory.read")) return json({ error: "forbidden", message: "Membership role does not grant memory.read" }, 403);
        const body = await readJson(request);
        if (typeof body?.conversation_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.conversation_id) ||
            typeof body?.message !== "string" || !body.message.trim() || body.message.length > 12000) {
          return json({ error: "invalid_agent_request", message: "conversation_id and a non-empty message of at most 12000 characters are required." }, 400);
        }
        const ownedConversation = await tenantPool.query(
          `SELECT id FROM dumich_conversations WHERE id = $1 AND tenant_id = $2 AND actor_id = $3`,
          [body.conversation_id, tenantId, actor]
        );
        if (!ownedConversation.rows[0]) return json({ error: "conversation_not_found" }, 404);
        const priorMessages = await tenantPool.query(
          `SELECT role, content FROM dumich_conversation_messages
            WHERE conversation_id = $1 AND tenant_id = $2 ORDER BY id DESC LIMIT 29`,
          [body.conversation_id, tenantId]
        );
        const conversationMessages = priorMessages.rows.reverse();
        conversationMessages.push({ role: "user", content: body.message.trim() });
        await tenantPool.query(
          `INSERT INTO dumich_conversation_messages
             (conversation_id, tenant_id, actor_id, role, content, trace_id)
           VALUES ($1, $2, $3, 'user', $4, $5)`,
          [body.conversation_id, tenantId, actor, body.message.trim(), traceId]
        );
        await tenantPool.query(
          `UPDATE dumich_conversations SET updated_at = NOW(),
             title = CASE WHEN title = 'Новый диалог' THEN LEFT($3, 80) ELSE title END
           WHERE id = $1 AND tenant_id = $2`,
          [body.conversation_id, tenantId, body.message.trim()]
        );
        if (!env.OPENAI_API_KEY) return json({ error: "model_not_configured", trace_id: traceId, message: "The model provider is not configured for this environment." }, 503);

        const providers = new ProviderRegistry().register("openai", openAIProviderFactory({
          apiKey: () => env.OPENAI_API_KEY,
          model: () => env.OPENAI_MODEL || "gpt-5.4-mini"
        }));
        const tools = new ToolRegistry().register({
          name: "memory.read",
          description: "Read one saved fact from this organization's private memory. Use this when a question depends on stored restaurant or organization profile information. If status is not_found, state that the information is not available; never assume zero.",
          approval: "not_required",
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["namespace", "key"],
            properties: { namespace: { type: "string" }, key: { type: "string" } }
          },
          execute: async ({ tenantId: toolTenantId, namespace, key }) => {
            if (!validKey(namespace) || !validKey(key)) {
              throw Object.assign(new Error("namespace and key must be valid strings"), { code: "INVALID_MEMORY_KEY" });
            }
            if (toolTenantId !== tenantId) throw Object.assign(new Error("Tenant scope mismatch"), { code: "TENANT_SCOPE_MISMATCH" });
            return memory.get({ tenantId, namespace, key });
          }
        });
        if(permissions.includes("marketing.history.read")&&env.DUMICH_REMARKED_HISTORY_ENABLED==="true"&&env.DUMICH_CONNECT_ENABLED==="true"){
          tools.register({name:"marketing.history.read",description:"Read historical ReMarked aggregate RFM, observed LTV, retention, observed marketing segments (30/60/90-day inactivity only when covered) and recommendations for a selected restaurant. Audience consent and birthdays are not supplied. First call with no objectId to list available restaurants. Never treat observed sales as total financial revenue.",approval:"not_required",schema:{type:"object",additionalProperties:false,properties:{objectId:{type:"string"},start:{type:"string"},end:{type:"string"}}},execute:async({tenantId:toolTenantId,objectId,start,end})=>{
            if(toolTenantId!==tenantId)throw Object.assign(Error("Tenant scope mismatch"),{code:"TENANT_SCOPE_MISMATCH"});
            const connect=createConnectRuntime({pool,actor:{id:actor,tenantId,role:authContext.role},env});
            if(!objectId){const d=await connect.list();return {objects:d.objects.filter(o=>o.active!==false&&d.connections.some(c=>c.object_id===o.id&&c.provider==="remarked"&&c.enabled&&c.state==="verified")).map(o=>({id:o.id,name:o.name}))};}
            return connect.historicalGuestAnalytics(objectId,{start,end});
          }});
        }
        const traceAudit = {
          write: event => audit.write({
            ...event,
            actor,
            metadata: { ...(event.metadata ?? {}), trace_id: traceId, organization_id: tenantId }
          }),
          list: args => audit.list(args)
        };
        const runtime = createPostgresStenRuntime({ providers, tools, pool: tenantPool, audit: traceAudit, clock });
        const expertKnowledge = selectKnowledge(knowledgeCore,body.message);
        const systemMessage = {
          role: "system",
          content: [
            "You are DUMICH AI, an operational management assistant for HoReCa. Answer in the user language, lead with the actionable conclusion, and keep routine answers concise.",
            "For complex reports, organize findings by facts, calculations, risks, causes, actions, owners, and deadlines. Do not fabricate sources, figures, periods, or completed actions.",
            "Use tools only when they materially improve factual accuracy. Do not call memory.read for general knowledge or information already present in the conversation.",
            "For financial calculations, show formula, input values, units, and period; if any input is missing, state what is missing instead of estimating.",
            "Use memory.read when the answer depends on saved organization or restaurant profile facts.",
            "Never invent missing facts. Missing is not zero: distinguish not_found, null, empty, and numeric zero.",
            "If memory.read returns not_found, say the information is not available and ask for the missing input when needed.",
            "Do not claim to have read data that the tool did not return. For historical guest analytics use marketing.history.read when available; distinguish incomplete coverage and observed LTV from predictions. For marketing strategies propose measurable 30/60/90-day plans, second visit, return, birthday, events and acquisition. Treat segment counts as observed guests, not eligible recipients. Draft offers with budget, consent check, control group and human review. Never claim a campaign was sent or a birthday is known without evidence."
          ].join(" ")
        };
        const result = await runtime.runAgent({
          tenantId,
          providerId: "openai",
          messages: [systemMessage, ...(expertKnowledge.context?[{role:"system",content:expertKnowledge.context}]:[]), ...conversationMessages],
          permissions,
          actor,
          traceId,
          maxSteps: 4
        });
        if (result.response?.text) {
          await tenantPool.query(
            `INSERT INTO dumich_conversation_messages
               (conversation_id, tenant_id, actor_id, role, content, trace_id)
             VALUES ($1, $2, $3, 'assistant', $4, $5)`,
            [body.conversation_id, tenantId, actor, result.response.text, traceId]
          );
        }
        await audit.write({
          tenantId, type: "agent.request", at: clock(), actor,
          outcome: result.status,
          metadata: { provider: "openai", model: result.response?.model ?? "gpt-5.4-mini", steps: result.steps ?? 0, toolCount: result.toolResults?.length ?? 0, knowledge_revision:expertKnowledge.revision, knowledge_source_ids:expertKnowledge.sources.map(s=>s.id), prompt_tokens: result.response?.usage?.promptTokens ?? null, completion_tokens: result.response?.usage?.completionTokens ?? null, total_tokens: result.response?.usage?.totalTokens ?? null, trace_id: traceId, organization_id: tenantId }
        });
        return json({
          status: result.status,
          trace_id: traceId,
          response: result.response?.text ?? null,
          toolResults: result.toolResults,
          steps: result.steps,
          usage: result.response?.usage ?? null,
          knowledge:knowledgeSummary(expertKnowledge),
          model: result.response?.model ?? "gpt-5.4-mini"
        });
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
      const modelUnavailable = ["MODEL_PROVIDER_ERROR", "MODEL_PROVIDER_TIMEOUT", "MODEL_API_KEY_MISSING", "MODEL_ID_MISSING"].includes(error?.code);
      const status = Number.isInteger(error?.status) ? error.status : modelUnavailable ? 503 : 500;
      const providerQuotaExhausted = error?.details?.providerCode === "credit_balance_exhausted" || error?.details?.httpStatus === 429;
      if (status >= 500) {
        try { await audit.write({ tenantId, type: "api.error", at: clock(), actor, outcome: "error", metadata: { code: error?.code ?? "INTERNAL_ERROR", ...(activeTraceId ? { trace_id: activeTraceId } : {}) } }); } catch {}
      }
      if (modelUnavailable) {
        return json({
          error: "model_provider_unavailable",
          message: providerQuotaExhausted
            ? "OpenAI API quota or credit balance is exhausted. Add API credits or configure a funded API key, then retry."
            : "The AI provider is temporarily unavailable or not configured. Check the provider settings and retry.",
          ...(activeTraceId ? { trace_id: activeTraceId } : {})
        }, status);
      }
      return json({ error: error?.code ?? "internal_error", ...(status < 500 ? { message: error.message } : {}), ...(activeTraceId ? { trace_id: activeTraceId } : {}) }, status);
    }
  };
}
