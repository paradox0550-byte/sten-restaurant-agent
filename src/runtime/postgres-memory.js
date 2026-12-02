import { RuntimeError, requireTenantId } from "./errors.js";

/** Durable tenant-scoped memory adapter. Supply a trusted PostgreSQL pool. */
export class PostgresTenantMemory {
  constructor({ pool } = {}) {
    if (!pool || typeof pool.query !== "function") {
      throw new TypeError("A PostgreSQL-compatible pool.query() is required");
    }
    this.pool = pool;
  }

  async get({ tenantId, namespace, key }) {
    const tenant = requireTenantId(tenantId);
    if (!namespace || !key) throw new RuntimeError("MEMORY_KEY_REQUIRED", "namespace and key are required.");
    const result = await this.pool.query(
      "SELECT value FROM dumrauf_tenant_memory WHERE tenant_id = $1 AND namespace = $2 AND memory_key = $3",
      [tenant, namespace, key]
    );
    return result.rows[0]
      ? { status: "found", value: structuredClone(result.rows[0].value) }
      : { status: "not_found", value: null };
  }

  async set({ tenantId, namespace, key, value }) {
    const tenant = requireTenantId(tenantId);
    if (!namespace || !key) throw new RuntimeError("MEMORY_KEY_REQUIRED", "namespace and key are required.");
    if (value === undefined) throw new RuntimeError("MEMORY_VALUE_REQUIRED", "Undefined is not a storable value.");
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new RuntimeError("MEMORY_VALUE_INVALID", "Memory value must be JSON serializable.");
    await this.pool.query(
      `INSERT INTO dumrauf_tenant_memory (tenant_id, namespace, memory_key, value)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (tenant_id, namespace, memory_key)
       DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [tenant, namespace, key, encoded]
    );
    return { status: "stored" };
  }

  async delete({ tenantId, namespace, key }) {
    const tenant = requireTenantId(tenantId);
    if (!namespace || !key) throw new RuntimeError("MEMORY_KEY_REQUIRED", "namespace and key are required.");
    const result = await this.pool.query(
      "DELETE FROM dumrauf_tenant_memory WHERE tenant_id = $1 AND namespace = $2 AND memory_key = $3",
      [tenant, namespace, key]
    );
    return { status: result.rowCount ? "deleted" : "not_found" };
  }
}
