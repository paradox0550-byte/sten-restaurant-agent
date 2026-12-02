import { RuntimeError, requireTenantId } from "./errors.js";

/** Atomic, durable one-time approval consumption. */
export class PostgresApprovalStore {
  constructor({ pool } = {}) {
    if (!pool || typeof pool.query !== "function") {
      throw new TypeError("A PostgreSQL-compatible pool.query() is required");
    }
    this.pool = pool;
  }

  async consume({ tenantId, fingerprint } = {}) {
    const tenant = requireTenantId(tenantId);
    if (typeof fingerprint !== "string" || !/^[a-f0-9]{64}$/i.test(fingerprint)) {
      throw new RuntimeError("APPROVAL_FINGERPRINT_REQUIRED", "A SHA-256 approval fingerprint is required.");
    }
    const result = await this.pool.query(
      `INSERT INTO dumrauf_runtime_approvals (tenant_id, fingerprint)
       VALUES ($1, $2)
       ON CONFLICT (tenant_id, fingerprint) DO NOTHING
       RETURNING fingerprint`,
      [tenant, fingerprint]
    );
    return result.rowCount === 1;
  }
}
