import test from "node:test";
import assert from "node:assert/strict";
import { ReMarkedMcpClient } from "../src/integrations/loyalty/remarked-mcp.js";

function fakeTransport(handler) {
  const calls = [];
  return { calls, transport: async ({ endpoint, request }) => {
    calls.push({ endpoint, request });
    return { jsonrpc: "2.0", id: request.id, result: await handler(request) };
  }};
}

test("MCP endpoint is pinned to official HTTPS host", () => {
  assert.throws(() => new ReMarkedMcpClient({ endpoint: "http://mcp.remarked.ru", transport: async () => ({}) }), /HTTPS/);
  assert.throws(() => new ReMarkedMcpClient({ endpoint: "https://evil.example/mcp", transport: async () => ({}) }), /HTTPS/);
});

test("MCP initialize and tool discovery use JSON-RPC methods", async () => {
  const fake = fakeTransport(request => {
    if (request.method === "initialize") return { protocolVersion: "2025-03-26", serverInfo: { name: "ReMarked", version: "1" } };
    if (request.method === "notifications/initialized") return {};
    if (request.method === "tools/list") return { tools: [{ name: "revenue_report", description: "Revenue", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] };
    throw new Error("unexpected method");
  });
  const api = new ReMarkedMcpClient({ transport: fake.transport });
  await api.initialize();
  const tools = await api.listTools();
  assert.equal(tools[0].name, "revenue_report");
  assert.deepEqual(fake.calls.map(x => x.request.method), ["initialize", "notifications/initialized", "tools/list"]);
});

test("read calls fail closed unless server explicitly marks tool read-only", async () => {
  const fake = fakeTransport(request => {
    if (request.method === "initialize") return { protocolVersion: "2025-03-26", serverInfo: { name: "ReMarked", version: "1" } };
    if (request.method === "notifications/initialized") return {};
    if (request.method === "tools/list") return { tools: [
      { name: "sales", annotations: { readOnlyHint: true } },
      { name: "unknown_safety", annotations: {} },
      { name: "danger", annotations: { readOnlyHint: true, destructiveHint: true } }
    ] };
    if (request.method === "tools/call") return { content: [{ type: "text", text: "ok" }] };
    throw new Error("unexpected method");
  });
  const api = new ReMarkedMcpClient({ transport: fake.transport });
  await api.initialize();
  await api.listTools();
  await api.callReadTool("sales", { from: "2026-12-01" });
  await assert.rejects(api.callReadTool("unknown_safety", {}), /read-only/);
  await assert.rejects(api.callReadTool("danger", {}), /read-only/);
  assert.equal(fake.calls.filter(x => x.request.method === "tools/call").length, 1);
});

test("write calls require per-tool approval and reject unknown tools", async () => {
  const fake = fakeTransport(request => {
    if (request.method === "initialize") return { protocolVersion: "2025-03-26", serverInfo: { name: "ReMarked", version: "1" } };
    if (request.method === "notifications/initialized") return {};
    if (request.method === "tools/list") return { tools: [{ name: "create_booking", annotations: { readOnlyHint: false } }] };
    if (request.method === "tools/call") return { content: [{ type: "text", text: "created" }] };
    throw new Error("unexpected method");
  });
  const api = new ReMarkedMcpClient({ transport: fake.transport });
  await api.initialize();
  await api.listTools();
  await assert.rejects(api.callWriteTool("create_booking", {}, null), /approval/);
  await assert.rejects(api.callWriteTool("missing", {}, {}), /Unknown/);
  const approval = { approved: true, toolName: "create_booking", approvedBy: "manager", reason: "one booking",
    expiresAt: new Date(Date.now() + 60_000).toISOString() };
  await api.callWriteTool("create_booking", { date: "2026-12-02" }, approval);
  assert.equal(fake.calls.filter(x => x.request.method === "tools/call").length, 1);
});
