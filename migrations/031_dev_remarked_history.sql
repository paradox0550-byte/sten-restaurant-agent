-- Historical marketing records; never store raw guest identifiers or contact details.
BEGIN;
CREATE TABLE IF NOT EXISTS dumich_connect.marketing_purchases (
 tenant_id text NOT NULL,
 connection_id uuid NOT NULL,
 revision bigint NOT NULL,
 purchase_id text NOT NULL CHECK (purchase_id ~ '^[0-9a-f]{64}$'),
 guest_id text CHECK (guest_id ~ '^[0-9a-f]{64}$'),
 visit_date date NOT NULL,
 amount_cents bigint NOT NULL,
 PRIMARY KEY (tenant_id, connection_id, revision, purchase_id),
 FOREIGN KEY (tenant_id, connection_id) REFERENCES dumich_connect.connections(tenant_id, connection_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS marketing_purchases_period_idx ON dumich_connect.marketing_purchases(tenant_id,connection_id,revision,visit_date);
CREATE TABLE IF NOT EXISTS dumich_connect.marketing_history_days (
 tenant_id text NOT NULL,
 connection_id uuid NOT NULL,
 revision bigint NOT NULL,
 covered_date date NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,connection_id,revision,covered_date),
 FOREIGN KEY (tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id) ON DELETE CASCADE
);
ALTER TABLE dumich_connect.marketing_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_purchases FORCE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_history_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_history_days FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.marketing_purchases,dumich_connect.marketing_history_days FROM PUBLIC;
-- No application grants until the revision-checked writer and reader are installed.
COMMIT;
