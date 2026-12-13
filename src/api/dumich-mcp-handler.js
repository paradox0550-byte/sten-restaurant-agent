import { createProviderRegistry } from "../integrations/provider-registry.js";

const VERSION = "2025-03-26";
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const tool = (name, description, properties = {}, required = []) => {
  // All tools require an authenticated MCP resource token. These hints do not grant access.
  const readOnly = true;
  const securitySchemes = [{ type: "oauth2", scopes: ["openid"] }];
  return {
    name, title: name.replaceAll("_", " "), description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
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
  tool("dumich_integration_status", "Статус конфигурации внутренних досок DUMICH. Не является проверкой подключения внешних сервисов.")
];
const tools = diagnostics;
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
export async function handleDumichMcp({ request, tenantId, actorId, env, pool }) {
  if (typeof actorId !== "string" || !actorId.trim()) { discoveryLog("rejected", { reason: "actor_required" }); return json({error:"actor_required"},403); }
  // The host has verified the JWT, active membership and role before dispatch.
  if (typeof tenantId !== "string" || !tenantId.trim()) { discoveryLog("rejected", { reason: "tenant_required" }); return json({error:"tenant_required"},403); }
  const visibleTools = diagnostics;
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
      serverInfo: { name: "dumich-ai", version: "1.0.0" },
      instructions: "DUMICH AI diagnostics. Tasks are managed in native DUMICH Task Boards."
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
  if (name === "dumich_list_integrations") return result(id, textResult({ providers: createProviderRegistry().catalog().map(({implemented,...p}) => ({...p, configured: null})) }));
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
  if (name === "dumich_integration_status") return result(id, textResult({ taskBoards: { configured: env.DUMICH_TASK_BOARDS_ENABLED === "true", connectivity: "internal" } }));
  return rpcError(id,-32602,"Unknown tool");
}
