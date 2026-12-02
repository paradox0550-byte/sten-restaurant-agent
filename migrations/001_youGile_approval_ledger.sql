-- Tenant-scoped, one-time approval ledger and audit trail for YouGile writes.
-- Apply with a migration runner using a privileged deployment role.
CREATE TABLE IF NOT EXISTS yougile_task_approvals (
  tenant_id TEXT NOT NULL,
  approval_id UUID NOT NULL,
  requested_by TEXT NOT NULL,
  consumed_by TEXT,
  fingerprint CHAR(64) NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'executing', 'succeeded', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  external_task_id TEXT,
  error_code TEXT,
  PRIMARY KEY (tenant_id, approval_id),
  CHECK (jsonb_typeof(payload) = 'object')
);
CREATE INDEX IF NOT EXISTS yougile_task_approvals_pending_expiry
  ON yougile_task_approvals (tenant_id, expires_at)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS yougile_integration_audit (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT,
  event_type TEXT NOT NULL,
  outcome TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (jsonb_typeof(metadata) = 'object')
);
CREATE INDEX IF NOT EXISTS yougile_integration_audit_tenant_time
  ON yougile_integration_audit (tenant_id, occurred_at DESC);
