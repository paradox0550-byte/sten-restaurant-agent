import test from "node:test";
import assert from "node:assert/strict";
import { createTenantScopedPool } from "../src/runtime/tenant-scoped-pool.js";

function fakePool({ failOn } = {}) {
  const calls = [];
  let released = 0;
  return {
    async query(sql, values = []) { calls.push({ sql, values }); return { rows: [] }; },
    calls,
    get released() { return released; },
    async connect() {
      return {
        async query(sql, values = []) {
          calls.push({ sql, values });
          if (sql === failOn) throw new Error("simulated query failure");
          return { rows: [{ ok: true }], rowCount: 1 };
        },
        release() { released++; }
      };
    }
  };
}

test("sets trusted tenant context inside each transaction and clears it on commit", async () => {
  const raw = fakePool();
  const db = createTenantScopedPool({ pool: raw, getTenantId: () => "tenant-server" });
  const result = await db.query("SELECT * FROM dumrauf_tenant_memory WHERE tenant_id = $1", ["tenant-server"]);
  assert.equal(result.rows[0].ok, true);
  assert.deepEqual(raw.calls.map(x => x.sql), [
    "BEGIN",
    "SELECT set_config('app.tenant_id', $1, true)",
    "SELECT * FROM dumrauf_tenant_memory WHERE tenant_id = $1",
    "COMMIT"
  ]);
  assert.deepEqual(raw.calls[1].values, ["tenant-server"]);
  assert.equal(raw.released, 1);
});

test("rolls back failed statements and always releases the pooled client", async () => {
  const raw = fakePool({ failOn: "SELECT broken" });
  const db = createTenantScopedPool({ pool: raw, getTenantId: () => "tenant-server" });
  await assert.rejects(() => db.query("SELECT broken"), /simulated query failure/);
  assert.equal(raw.calls.at(-1).sql, "ROLLBACK");
  assert.equal(raw.released, 1);
});

test("rejects missing trusted tenant identity before acquiring a connection", async () => {
  const raw = fakePool();
  const db = createTenantScopedPool({ pool: raw, getTenantId: () => "" });
  await assert.rejects(() => db.query("SELECT 1"), /trusted tenant id/);
  assert.equal(raw.calls.length, 0);
  assert.equal(raw.released, 0);
});

test("supports query-only test doubles without changing their behavior", async () => {
  const calls = [];
  const raw = { async query(sql, values) { calls.push({ sql, values }); return { rows: [] }; } };
  const db = createTenantScopedPool({ pool: raw, getTenantId: () => "tenant-server" });
  await db.query("SELECT 1", [1]);
  assert.deepEqual(calls, [{ sql: "SELECT 1", values: [1] }]);
});
