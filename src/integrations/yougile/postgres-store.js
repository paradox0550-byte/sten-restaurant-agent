const required = (value, name) => {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(name + " must be a non-empty string");
  return value.trim();
};

/**
 * PostgreSQL-backed approval and audit store.
 * The pool is injected by the trusted production host; this module does not own credentials.
 */
export function createYouGilePostgresStore({ pool, clock = () => new Date() } = {}) {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL-compatible pool.query() is required");

  async function createApproval({ tenantId, actorId, approvalId, fingerprint, payload, expiresAt }) {
    const values = [
      required(tenantId, "tenantId"),
      required(actorId, "actorId"),
      required(approvalId, "approvalId"),
      required(fingerprint, "fingerprint"),
      JSON.stringify(payload),
      expiresAt
    ];
    const result = await pool.query(
      `INSERT INTO yougile_task_approvals
        (tenant_id, requested_by, approval_id, fingerprint, payload, status, expires_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, 'pending', $6)
       RETURNING approval_id, tenant_id, requested_by, fingerprint, payload, status, expires_at`,
      values
    );
    return result.rows[0];
  }

  async function consumeApproval({ tenantId, actorId, approvalId, fingerprint, connectionScope = null }) {
    const result = await pool.query(
      `UPDATE yougile_task_approvals
          SET status = 'executing', consumed_by = $2, consumed_at = $5
        WHERE tenant_id = $1
          AND approval_id = $3
          AND requested_by = $2
          AND fingerprint = $4
          AND status = 'pending'
          AND expires_at > $5
          AND COALESCE(payload->'connectionScope','null'::jsonb) = $6::jsonb
        RETURNING approval_id, tenant_id, requested_by, consumed_by, fingerprint, payload, status, expires_at`,
      [
        required(tenantId, "tenantId"),
        required(actorId, "actorId"),
        required(approvalId, "approvalId"),
        required(fingerprint, "fingerprint"),
        clock(),
        JSON.stringify(connectionScope)
      ]
    );
    return result.rows[0] ?? null;
  }

  async function markSucceeded({ tenantId, approvalId, externalTaskId }) {
    const result = await pool.query(
      `UPDATE yougile_task_approvals
          SET status = 'succeeded', external_task_id = $3, finished_at = $4
        WHERE tenant_id = $1 AND approval_id = $2 AND status = 'executing'
        RETURNING approval_id, status, external_task_id`,
      [required(tenantId, "tenantId"), required(approvalId, "approvalId"), externalTaskId ?? null, clock()]
    );
    if (!result.rows[0]) throw new Error("Approval execution state was not found; reconcile the YouGile task before retrying");
    return result.rows[0];
  }

  async function markFailed({ tenantId, approvalId, errorCode }) {
    const result = await pool.query(
      `UPDATE yougile_task_approvals
          SET status = 'failed', error_code = $3, finished_at = $4
        WHERE tenant_id = $1 AND approval_id = $2 AND status = 'executing'
        RETURNING approval_id, status`,
      [required(tenantId, "tenantId"), required(approvalId, "approvalId"), String(errorCode ?? "EXECUTION_FAILED").slice(0, 100), clock()]
    );
    return result.rows[0] ?? null;
  }

  async function appendAudit({ tenantId, actorId, eventType, outcome, metadata = {} }) {
    const result = await pool.query(
      `INSERT INTO yougile_integration_audit (tenant_id, actor_id, event_type, outcome, metadata, occurred_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       RETURNING event_id`,
      [
        required(tenantId, "tenantId"),
        actorId == null ? null : required(actorId, "actorId"),
        required(eventType, "eventType"),
        required(outcome, "outcome"),
        JSON.stringify(metadata),
        clock()
      ]
    );
    return result.rows[0];
  }


  async function createStructureApproval({ tenantId, actorId, approvalId, fingerprint, payload, expiresAt }) {
    const result = await pool.query(
      `INSERT INTO yougile_structure_approvals
        (tenant_id, requested_by, approval_id, fingerprint, payload, status, expires_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, 'pending', $6)
       RETURNING approval_id, tenant_id, requested_by, fingerprint, payload, status, expires_at`,
      [required(tenantId, "tenantId"), required(actorId, "actorId"), required(approvalId, "approvalId"), required(fingerprint, "fingerprint"), JSON.stringify(payload), expiresAt]
    );
    return result.rows[0];
  }

  async function consumeStructureApproval({ tenantId, actorId, approvalId, fingerprint }) {
    const result = await pool.query(
      `UPDATE yougile_structure_approvals
          SET status = 'executing', consumed_at = $5
        WHERE tenant_id = $1 AND requested_by = $2 AND approval_id = $3
          AND fingerprint = $4 AND status = 'pending' AND expires_at > $5
        RETURNING approval_id, payload, fingerprint, status`,
      [required(tenantId, "tenantId"), required(actorId, "actorId"), required(approvalId, "approvalId"), required(fingerprint, "fingerprint"), clock()]
    );
    return result.rows[0] ?? null;
  }

  async function finishStructureApproval({ tenantId, approvalId, status, result: outcome }) {
    if (!["succeeded", "failed"].includes(status)) throw new TypeError("Invalid structure approval status");
    const result = await pool.query(
      `UPDATE yougile_structure_approvals SET status = $3, result = $4::jsonb, finished_at = $5
        WHERE tenant_id = $1 AND approval_id = $2 AND status = 'executing'
        RETURNING approval_id, status`,
      [required(tenantId, "tenantId"), required(approvalId, "approvalId"), status, JSON.stringify(outcome ?? {}), clock()]
    );
    if (!result.rows[0]) throw new Error("Structure approval execution state was not found");
    return result.rows[0];
  }

  return Object.freeze({ createApproval, consumeApproval, markSucceeded, markFailed, appendAudit,
    createStructureApproval, consumeStructureApproval, finishStructureApproval });
}
