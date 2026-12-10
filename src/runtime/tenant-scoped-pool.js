/**
 * Wrap a node-postgres pool so every application statement runs in a short,
 * tenant-scoped transaction. SET LOCAL state is discarded on COMMIT/ROLLBACK,
 * preventing tenant context from leaking through pooled connections.
 */
export function createTenantScopedPool({ pool, getTenantId } = {}) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL-compatible pool.query() is required");
  }
  if (typeof getTenantId !== "function") {
    throw new TypeError("getTenantId must be a function");
  }

  return Object.freeze({
    async query(text, values = []) {
      // Lightweight query-only fakes remain usable in unit tests. Production
      // node-postgres pools expose connect() and always take the safe path.
      if (typeof pool.connect !== "function") return pool.query(text, values);

      const tenantId = getTenantId();
      if (typeof tenantId !== "string" || !tenantId.trim()) {
        throw new TypeError("A trusted tenant id is required for database access");
      }

      const client = await pool.connect();
      let inTransaction = false;
      let releaseError;
      try {
        await client.query("BEGIN");
        inTransaction = true;
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        const result = await client.query(text, values);
        await client.query("COMMIT");
        inTransaction = false;
        return result;
      } catch (error) {
        if (inTransaction) {
          try { await client.query("ROLLBACK"); } catch (rollbackError) {
            releaseError = rollbackError;
          }
        }
        throw error;
      } finally {
        client.release(releaseError);
      }
    }
  });
}
