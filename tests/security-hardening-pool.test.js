import test from "node:test";
import assert from "node:assert/strict";
import { createTenantScopedPool } from "../src/runtime/tenant-scoped-pool.js";
test("failed rollback discards the pooled client", async () => {
  const original = new Error("statement failed");
  const rollback = new Error("rollback failed");
  let released;
  const client = { async query(sql) {
    if (sql === "ROLLBACK") throw rollback;
    if (sql === "SELECT broken") throw original;
  }, release(error) { released = error; } };
  const scoped = createTenantScopedPool({pool:{query(){},async connect(){return client;}},getTenantId:()=>"tenant-a"});
  await assert.rejects(scoped.query("SELECT broken"), error=>error===original);
  assert.equal(released,rollback);
});
test("successful rollback returns the clean client", async () => {
  let released = "not released";
  const client = {async query(sql){if(sql==="SELECT broken")throw Error("broken");},release(error){released=error;}};
  const scoped=createTenantScopedPool({pool:{query(){},async connect(){return client;}},getTenantId:()=>"tenant-a"});
  await assert.rejects(scoped.query("SELECT broken"),/broken/);
  assert.equal(released,undefined);
});
