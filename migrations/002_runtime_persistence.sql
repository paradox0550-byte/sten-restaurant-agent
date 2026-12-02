-- Durable tenant-scoped runtime persistence for DUMRAUF.
-- Apply with a privileged migration role before enabling these adapters.
CREATE TABLE IF NOT EXISTS dumrauf_tenant_memory (
  tenant_id TEXT NOT NULL,
  namespace TEXT NOT NULL,
  memory_key TEXT NOT NULL,
  value JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, namespace, memory_key),
  CHECK (jsonb_typeof(value) IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS dumrauf_runtime_audit (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  actor_id TEXT,
  outcome TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  CHECK (jsonb_typeof(metadata) = 'object')
);
CREATE INDEX IF NOT EXISTS dumrauf_runtime_audit_tenant_time
  ON dumrauf_runtime_audit (tenant_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS dumrauf_runtime_approvals (
  tenant_id TEXT NOT NULL,
  fingerprint CHAR(64) NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, fingerprint)
);
