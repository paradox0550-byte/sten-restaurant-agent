import { RuntimeError, requireTenantId } from "./errors.js";

/** Durable tenant-filtered audit sink. Metadata must not contain credentials or raw secrets. */
export class PostgresAuditSink {
  constructor({ pool } = {}) {
    if (!pool || typeof pool.query !== "function") {
      throw new TypeError("A PostgreSQL-compatible pool.query() is required");
    }
    this.pool = pool;
  }

  async write(event) {
    const tenantId = requireTenantId(event?.tenantId);
    if (!event?.type || !event?.at) {
      throw new RuntimeError("INVALID_AUDIT_EVENT", "Audit event requires type and timestamp.");
    }
    const metadata = event.metadata ?? {};
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
      throw new RuntimeError("INVALID_AUDIT_METADATA", "Audit metadata must be an object.");
    }
    const result = await this.pool.query(
      `INSERT INTO dumrauf_runtime_audit
        (tenant_id, event_type, occurred_at, actor_id, outcome, metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       RETURNING event_id`,
      [tenantId, event.type, event.at, event.actor ?? null, event.outcome ?? "recorded", JSON.stringify(metadata)]
    );
    return { status: "recorded", id: String(result.rows[0].event_id) };
  }

  async list({ tenantId, limit = 100 } = {}) {
    const tenant = requireTenantId(tenantId);
    const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 1000) : 100;
    const result = await this.pool.query(
      `SELECT event_id, tenant_id, event_type, occurred_at, actor_id, outcome, metadata
       FROM dumrauf_runtime_audit
       WHERE tenant_id = $1
       ORDER BY occurred_at DESC, event_id DESC
       LIMIT $2`,
      [tenant, safeLimit]
    );
    return result.rows.map(row => ({
      id: String(row.event_id),
      tenantId: row.tenant_id,
      type: row.event_type,
      at: row.occurred_at instanceof Date ? row.occurred_at.toISOString() : row.occurred_at,
      actor: row.actor_id ?? "runtime",
      outcome: row.outcome,
      metadata: structuredClone(row.metadata ?? {})
    }));
  }
}
