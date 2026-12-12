import { createProviderRegistry } from "../integrations/provider-registry.js";
import { createYouGileClient } from "../integrations/yougile/client.js";
import { createYouGilePostgresStore } from "../integrations/yougile/postgres-store.js";
import { createApprovedYouGileTaskService } from "../integrations/yougile/approved-task-service.js";
import { createApprovedYouGileStructureService } from "../integrations/yougile/approved-structure-service.js";

const VERSION = "2025-03-26";
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const tool = (name, description, properties = {}, required = []) => {
  // All tools require an authenticated MCP resource token. These hints do not grant access.
  const readOnly = name.startsWith("dumich_") || name.startsWith("yougile_list_") || name === "yougile_get_task";
  const securitySchemes = [{ type: "oauth2", scopes: ["openid"] }];
  return {
    name, title: name.replaceAll("_", " "), description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: name.startsWith("yougile_") },
    securitySchemes, _meta: { securitySchemes }
  };
};
function discoveryLog(event, details = {}) {
  // Fixed fields only: never record access tokens, actor IDs, request arguments or business data.
  console.info("[DUMICH_MCP]", JSON.stringify({ event, ...details }));
}
const diagnostics = [
  tool("dumich_list_integrations", "Каталог систем интеграции. Не подтверждает подключение или доступность бизнес-данных."),
  tool("dumich_health", "Проверка доступности MCP-обработчика. Не проверяет внешние сервисы."),
  tool("dumich_database_health", "Проверка соединения с базой в текущем рабочем пространстве. Не читает бизнес-данные."),
  tool("dumich_version", "Версия текущего MCP-протокола и сервера."),
  tool("dumich_capabilities", "Перечень реально объявленных инструментов MCP."),
  tool("dumich_integration_status", "Статус конфигурации YouGile без раскрытия секретов. Не является проверкой подключения.")
];
const tools = [
  ...diagnostics,
  tool("yougile_list_projects", "Получить проекты подключённой компании YouGile.", { limit: { type: "integer", minimum: 1, maximum: 100 } }),
  tool("yougile_list_boards", "Получить доски подключённой компании YouGile.", { limit: { type: "integer", minimum: 1, maximum: 100 } }),
  tool("yougile_list_columns", "Получить колонки конкретной доски YouGile.", { boardId: { type: "string", minLength: 1 } }, ["boardId"]),
  tool("yougile_list_users", "Получить пользователей YouGile для назначения задач.", { limit: { type: "integer", minimum: 1, maximum: 100 } }),
  tool("yougile_list_tasks", "Найти задачи в YouGile. Передавай фильтры только если они известны.", { columnId: { type: "string" }, assigned: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 100 } }),
  tool("yougile_get_task", "Получить задачу YouGile по её ID.", { taskId: { type: "string", minLength: 1 } }, ["taskId"]),
  tool("yougile_prepare_structure", "Подготовить план создания или настройки проектов, досок и колонок. Ничего не меняет в YouGile. Покажи все операции пользователю и жди подтверждения через защищённый GitHub Environment.", {
    operations: { type: "array", minItems: 1, maxItems: 30, items: { type: "object", properties: {
      type: { type: "string", enum: ["project.create", "project.update", "board.create", "board.update", "column.create", "column.update"] },
      id: { type: "string" }, data: { type: "object", additionalProperties: true }
    }, required: ["type", "data"], additionalProperties: false } }
  }, ["operations"]),
  tool("yougile_prepare_task", "Подготовить черновик задачи и сохранить одноразовое согласование. НЕ создаёт задачу. Покажи пользователю точное место и содержимое, затем жди его явного подтверждения в защищённом GitHub Environment.", {
    projectId: { type: "string", minLength: 1 }, boardId: { type: "string", minLength: 1 },
    columnId: { type: "string", minLength: 1 }, title: { type: "string", minLength: 1, maxLength: 500 },
    description: { type: "string", maxLength: 10000 }, assigned: { type: "array", items: { type: "string" } },
    deadline: { type: "object", additionalProperties: true }
  }, ["projectId", "boardId", "columnId", "title"])
];
function rpcError(id, code, message) { return json({ jsonrpc: "2.0", id, error: { code, message } }); }
function result(id, value) { return json({ jsonrpc: "2.0", id, result: value }); }
function textResult(value) {
  return { content: [{ type: "text", text: JSON.stringify(value) }], isError: false };
}
async function readBody(request) {
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > 100_000) throw Object.assign(new Error("Request too large"), { status: 413 });
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error("Invalid JSON-RPC body"), { status: 400 }); }
}
export async function handleYouGileMcp({ request, tenantId, actorId, env, pool, clock, fetchImpl = globalThis.fetch }) {
  if (typeof actorId !== "string" || !actorId.trim()) { discoveryLog("rejected", { reason: "actor_required" }); return json({error:"actor_required"},403); }
  // The host has verified the JWT, active membership and role before dispatch.
  if (typeof tenantId !== "string" || !tenantId.trim()) { discoveryLog("rejected", { reason: "tenant_required" }); return json({error:"tenant_required"},403); }
  // The legacy deployment-wide YouGile credential is NOT shared with other tenants.
  const legacyTenant = Boolean(env.DUMRAUF_TENANT_ID && tenantId === env.DUMRAUF_TENANT_ID);
  const integrationAvailable = legacyTenant && Boolean(env.YOUGILE_API_KEY);
  const visibleTools = integrationAvailable ? tools : diagnostics;
  if (request.method === "GET") { discoveryLog("get_not_supported"); return new Response(null, {status:405,headers:{allow:"POST","cache-control":"no-store"}}); }
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!pool) { discoveryLog("rejected", {reason:"database_not_configured"}); return json({ error: "database_not_configured" }, 503); }
  let message;
  try { message = await readBody(request); } catch (error) { return json({ error: error.message }, error.status ?? 400); }
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") return rpcError(message?.id ?? null, -32600, "Invalid Request");
  const id = message.id ?? null;
  if (message.method.startsWith("notifications/")) return new Response(null, { status: 202 });
  if (message.method === "initialize") {
    const requested = message.params?.protocolVersion;
    discoveryLog("initialize", { requestedVersion: ["2025-03-26","2025-06-18","2025-11-25","2026-07-28"].includes(requested) ? requested : "other", returnedVersion: VERSION });
    return result(id, {
      protocolVersion: requested === VERSION ? requested : VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "dumrauf-yougile", version: "1.0.0" },
      instructions: integrationAvailable ? "DUMRAUF YouGile tools. Task preparation never creates a task. After showing the exact draft, wait for the user to approve through the protected GitHub yougile-production environment. No execute tool is exposed to the model." : "DUMICH diagnostics for the authenticated workspace. External integrations are not enabled for this workspace."
    });
  }
  if (message.method === "ping") return result(id, {});
  if (message.method === "tools/list") {
    const listed = visibleTools;
    discoveryLog("tools_list", { count: listed.length });
    return result(id, { tools: listed });
  }
  if (message.method !== "tools/call") { discoveryLog("unsupported_method", { method: message.method === "server/discover" ? "server/discover" : "other" }); return rpcError(id, -32601, "Method not found"); }
  const name = message.params?.name;
  const args = message.params?.arguments ?? {};
  const known = tools.some(item => item.name === name);
  if (!known) return rpcError(id, -32602, "Unknown tool");
  if (name === "dumich_list_integrations") return result(id, textResult({ providers: createProviderRegistry().catalog().map(({implemented,...p}) => ({...p, configured: p.id === "yougile" ? integrationAvailable : null})) }));
  if (name === "dumich_health") return result(id, textResult({ mcp: "available", upstreamVerified: false }));
  if (name === "dumich_database_health") {
    try {
      const probe = await pool.query("SELECT 1 AS connectivity_check");
      const ok = probe.rows?.[0]?.connectivity_check === 1;
      discoveryLog("database_health", { ok });
      return result(id, { ...textResult({ database: ok ? "available" : "unavailable" }), isError: !ok });
    } catch {
      discoveryLog("database_health", { ok: false });
      return result(id, { ...textResult({ database: "unavailable" }), isError: true });
    }
  }
  if (name === "dumich_version") return result(id, textResult({ protocolVersion: VERSION, serverVersion: "1.0.0" }));
  if (name === "dumich_capabilities") return result(id, textResult({ tools: visibleTools.map(item => item.name) }));
  if (name === "dumich_integration_status") return result(id, textResult({ yougile: { configured: integrationAvailable, connectivity: "not_checked" } }));
  if (!integrationAvailable) {
    // Check execution separately from discovery: a forged tools/call cannot use the shared key.
    discoveryLog("integration_denied");
    return result(id, { ...textResult({ error: "yougile_not_configured" }), isError: true });
  }
  const client = createYouGileClient({ apiKey: env.YOUGILE_API_KEY, baseUrl: env.YOUGILE_BASE_URL || "https://yougile.com/api-v2", fetchImpl });
  try {
    let value;
    if (name === "yougile_list_projects") value = { projects: await client.listProjects({ pageSize: args.limit ?? 100, maxPages: 1 }) };
    else if (name === "yougile_list_boards") value = { boards: await client.listBoards({ pageSize: args.limit ?? 100, maxPages: 1 }) };
    else if (name === "yougile_list_columns") value = { columns: await client.listColumns(args.boardId, { pageSize: 100, maxPages: 20 }) };
    else if (name === "yougile_list_users") value = { users: await client.listUsers({ pageSize: args.limit ?? 100, maxPages: 1 }) };
    else if (name === "yougile_list_tasks") value = { tasks: await client.listTasks({ ...(args.columnId ? { columnId: args.columnId } : {}), ...(args.assigned ? { assigned: args.assigned } : {}) }, { pageSize: args.limit ?? 100, maxPages: 1 }) };
    else if (name === "yougile_get_task") value = { task: await client.getTask(args.taskId) };
    else if (name === "yougile_prepare_structure") {
      const store = createYouGilePostgresStore({ pool, clock: () => new Date(clock()) });
      const service = createApprovedYouGileStructureService({ client, store, clock: () => new Date(clock()) });
      value = await service.prepare({ tenantId, actorId, operations: args.operations });
      value.nextStep = "Покажи полный план без изменений. После явного согласия пользователя запусти защищённый workflow approve-yougile-structure.yml. До этого ничего не создаётся и не меняется.";
    }
    else if (name === "yougile_prepare_task") {
      const store = createYouGilePostgresStore({ pool, clock: () => new Date(clock()) });
      const service = createApprovedYouGileTaskService({ client, store, clock: () => new Date(clock()) });
      value = { ...(await service.prepare({
        tenantId, actorId,
        title: args.title, description: args.description,
        destination: { projectId: args.projectId, boardId: args.boardId, columnId: args.columnId },
        assigned: args.assigned, deadline: args.deadline
      })), confirmationRequired: true, execution: "not_created", nextStep: "Покажи пользователю эту карточку без изменений. После его явного согласия запускается защищённый GitHub workflow; не заявляй, что задача создана." };
    }
    return result(id, textResult(value));
  } catch (error) {
    return result(id, { ...textResult({ error: error?.name === "YouGileApiError" ? "yougile_api_error" : "operation_failed", message: error?.status && error.status < 500 ? error.message : "YouGile request failed", upstreamStatus: error?.status ?? null }), isError: true });
  }
}
