import test from "node:test";
import assert from "node:assert/strict";
import { ProviderRegistry, ToolRegistry, createPostgresStenRuntime } from "../src/runtime/index.js";

function fakePool() {
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("SELECT value FROM dumrauf_tenant_memory")) {
        return { rows: [{ value: { location: "Sochi" } }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO dumrauf_tenant_memory")) return { rows: [], rowCount: 1 };
      if (sql.includes("DELETE FROM dumrauf_tenant_memory")) return { rows: [], rowCount: 1 };
      if (sql.includes("INSERT INTO dumrauf_runtime_audit")) return { rows: [{ event_id: 7 }], rowCount: 1 };
      if (sql.includes("INSERT INTO dumrauf_runtime_approvals")) return { rows: [{ fingerprint: values[1] }], rowCount: 1 };
      if (sql.includes("SELECT event_id, tenant_id")) return { rows: [], rowCount: 0 };
      throw new Error("Unexpected SQL in test: " + sql);
    }
  };
}

test("PostgreSQL runtime factory wires durable tenant memory, audit and approvals", async () => {
  const pool = fakePool();
  const providers = new ProviderRegistry().register("mock", {
    async complete() { return { text: "ok" }; }
  });
  const tools = new ToolRegistry();
  const runtime = createPostgresStenRuntime({ providers, tools, pool, clock: () => "2026-12-03T00:00:00.000Z" });

  assert.deepEqual(await runtime.readMemory({ tenantId: "restaurant-a", namespace: "profile", key: "location" }), {
    status: "found", value: { location: "Sochi" }
  });
  assert.deepEqual(await runtime.writeMemory({ tenantId: "restaurant-a", namespace: "profile", key: "covers", value: 80 }), {
    status: "stored"
  });
  const result = await runtime.run({ tenantId: "restaurant-a", providerId: "mock" });
  assert.equal(result.response.text, "ok");
  assert.ok(pool.calls.some(call => call.sql.includes("dumrauf_tenant_memory")));
  assert.ok(pool.calls.some(call => call.sql.includes("dumrauf_runtime_audit")));
});

test("PostgreSQL runtime factory requires a host-supplied pool", () => {
  const providers = new ProviderRegistry().register("mock", { async complete() { return { text: "ok" }; } });
  assert.throws(() => createPostgresStenRuntime({ providers, tools: new ToolRegistry() }), /PostgreSQL-compatible pool/);
});
