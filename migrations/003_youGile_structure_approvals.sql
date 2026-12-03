-- Separate one-time approval ledger for project, board and column changes.
CREATE TABLE IF NOT EXISTS yougile_structure_approvals (
  tenant_id TEXT NOT NULL,
  approval_id UUID NOT NULL,
  requested_by TEXT NOT NULL,
  fingerprint CHAR(64) NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'executing', 'succeeded', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  result JSONB,
  PRIMARY KEY (tenant_id, approval_id),
  CHECK (jsonb_typeof(payload) = 'object')
);
CREATE INDEX IF NOT EXISTS yougile_structure_approvals_pending_expiry
  ON yougile_structure_approvals (tenant_id, expires_at) WHERE status = 'pending';
