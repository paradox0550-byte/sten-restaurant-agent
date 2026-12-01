const DEFAULT_ENDPOINT = "https://mcp.remarked.ru/api/v1/mcp";

function assertEndpoint(endpoint) {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.hostname !== "mcp.remarked.ru") {
    throw new TypeError("ReMarked MCP endpoint must use HTTPS on mcp.remarked.ru");
  }
  return url.toString();
}
function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object`);
  return value;
}

/**
 * MCP adapter for ReMarked.
 *
 * Authentication is deliberately supplied by the host transport (OAuth /
 * connector session). This module never treats a point key as a bearer token
 * and never implements an undocumented OAuth exchange.
 *
 * Transport contract: async ({ endpoint, request }) => JSON-RPC response.
 */
export class ReMarkedMcpClient {
  constructor({ transport, endpoint = DEFAULT_ENDPOINT, clientInfo = { name: "dumrauf-loyalty", version: "1.0.0" } } = {}) {
    if (typeof transport !== "function") throw new TypeError("MCP transport must be provided by an authenticated host");
    this.transport = transport;
    this.endpoint = assertEndpoint(endpoint);
    this.clientInfo = clientInfo;
    this.nextId = 1;
    this.initialized = false;
    this.tools = new Map();
  }

  async #rpc(method, params = {}) {
    const request = { jsonrpc: "2.0", id: this.nextId++, method, params };
    const response = await this.transport({ endpoint: this.endpoint, request });
    if (!response || response.jsonrpc !== "2.0" || response.id !== request.id) {
      throw new Error("Invalid MCP JSON-RPC response");
    }
    if (response.error) {
      const error = new Error(response.error.message || "MCP request failed");
      error.code = response.error.code;
      throw error;
    }
    return response.result;
  }

  async initialize() {
    const result = await this.#rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: this.clientInfo
    });
    if (!result?.protocolVersion || !result?.serverInfo) throw new Error("MCP initialize response is incomplete");
    this.initialized = true;
    await this.#rpc("notifications/initialized");
    return { protocolVersion: result.protocolVersion, serverInfo: result.serverInfo };
  }

  async listTools() {
    if (!this.initialized) throw new Error("MCP client must be initialized first");
    const result = await this.#rpc("tools/list");
    if (!Array.isArray(result?.tools)) throw new Error("MCP tools/list response has no tools array");
    this.tools = new Map(result.tools.map(tool => [tool.name, tool]));
    return result.tools.map(tool => ({
      name: tool.name,
      description: tool.description || "",
      inputSchema: tool.inputSchema || {},
      annotations: tool.annotations || {}
    }));
  }

  async callReadTool(name, args = {}) {
    if (!this.initialized) throw new Error("MCP client must be initialized first");
    const tool = this.tools.get(name);
    if (!tool) throw new Error("Unknown MCP tool; call listTools first");
    if (tool.annotations?.readOnlyHint !== true || tool.annotations?.destructiveHint === true ||
        tool.annotations?.openWorldHint === true) {
      throw new Error("Tool is not explicitly certified as safe read-only; refusing call");
    }
    return this.#rpc("tools/call", { name, arguments: assertObject(args, "arguments") });
  }

  async callWriteTool(name, args, approval) {
    if (!this.initialized) throw new Error("MCP client must be initialized first");
    const tool = this.tools.get(name);
    if (!tool) throw new Error("Unknown MCP tool; call listTools first");
    if (tool.annotations?.readOnlyHint === true) throw new Error("Read-only MCP tool cannot be routed through write gateway");
    if (!approval || approval.approved !== true || approval.toolName !== name ||
        typeof approval.approvedBy !== "string" || !approval.approvedBy.trim() ||
        typeof approval.reason !== "string" || !approval.reason.trim() ||
        !Number.isFinite(Date.parse(approval.expiresAt)) || Date.parse(approval.expiresAt) <= Date.now()) {
      throw new Error("A valid, unexpired, tool-specific human approval is required");
    }
    return this.#rpc("tools/call", { name, arguments: assertObject(args, "arguments") });
  }
}
