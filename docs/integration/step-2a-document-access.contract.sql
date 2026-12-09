-- CONTRACT_ONLY: schema/security contract for Step 2A; not a production migration.
-- Classification is ordered by rank. Implementations MUST compare ranks, never labels lexically.
CREATE SCHEMA IF NOT EXISTS dumich_contract;

CREATE TABLE dumich_contract.document_access_grants (
  grant_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('tenant','object','document')),
  object_id uuid,
  document_id uuid,
  principal_type text NOT NULL CHECK (principal_type IN ('user','role','service')),
  principal_id text NOT NULL CHECK (length(principal_id) BETWEEN 1 AND 200),
  permission text NOT NULL CHECK (permission IN ('document.list','document.read')),
  classification_max text NOT NULL CHECK (classification_max IN ('public','internal','confidential','restricted')),
  classification_max_rank smallint GENERATED ALWAYS AS
    (CASE classification_max WHEN 'public' THEN 0 WHEN 'internal' THEN 1
      WHEN 'confidential' THEN 2 WHEN 'restricted' THEN 3 END) STORED,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid NOT NULL,
  audit_event_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  CHECK ((scope='tenant' AND object_id IS NULL AND document_id IS NULL)
      OR (scope='object' AND object_id IS NOT NULL AND document_id IS NULL)
      OR (scope='document' AND object_id IS NOT NULL AND document_id IS NOT NULL)),
  CHECK (expires_at IS NULL OR expires_at > created_at),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX document_access_grants_lookup_idx
  ON dumich_contract.document_access_grants
  (tenant_id, scope, object_id, document_id, principal_type, principal_id, permission, classification_max_rank)
  WHERE revoked_at IS NULL;

-- Explicit Core allowlist model. An allowlist entry is a bounded authorization
-- source, not a bypass: tenant, principal, scope, permission and classification
-- ceiling are mandatory; expiry/revocation and audit provenance are supported.
CREATE TABLE dumich_contract.document_access_allowlist (
  allowlist_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('tenant','object','document')),
  object_id uuid,
  document_id uuid,
  principal_type text NOT NULL CHECK (principal_type IN ('user','role','service')),
  principal_id text NOT NULL CHECK (length(principal_id) BETWEEN 1 AND 200),
  permission text NOT NULL CHECK (permission IN ('document.list','document.read')),
  classification_max text NOT NULL CHECK (classification_max IN ('public','internal','confidential','restricted')),
  classification_max_rank smallint GENERATED ALWAYS AS
    (CASE classification_max WHEN 'public' THEN 0 WHEN 'internal' THEN 1
      WHEN 'confidential' THEN 2 WHEN 'restricted' THEN 3 END) STORED,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid NOT NULL,
  audit_event_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  CHECK ((scope='tenant' AND object_id IS NULL AND document_id IS NULL)
      OR (scope='object' AND object_id IS NOT NULL AND document_id IS NULL)
      OR (scope='document' AND object_id IS NOT NULL AND document_id IS NOT NULL)),
  CHECK (expires_at IS NULL OR expires_at > created_at),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX document_access_allowlist_lookup_idx
  ON dumich_contract.document_access_allowlist
  (tenant_id, scope, object_id, document_id, principal_type, principal_id, permission, classification_max_rank)
  WHERE revoked_at IS NULL;

-- Privilege boundary for the application role. Tables are owned by a separate
-- migration/owner role. Explicitly revoke mutation privileges, then grant only
-- SELECT/INSERT. No UPDATE/DELETE grants are issued here.
REVOKE UPDATE, DELETE ON dumich_contract.audit_events FROM dumich_application;
REVOKE UPDATE, DELETE ON dumich_contract.document_versions FROM dumich_application;
GRANT SELECT, INSERT ON dumich_contract.audit_events TO dumich_application;
GRANT SELECT, INSERT ON dumich_contract.document_versions TO dumich_application;

COMMENT ON TABLE dumich_contract.document_access_grants IS
  'Contract only. Missing, expired or revoked grant means deny.';
COMMENT ON TABLE dumich_contract.document_access_allowlist IS
  'Core-owned bounded allowlist. It does not bypass tenant membership, RBAC or clearance.';
COMMENT ON COLUMN dumich_contract.document_access_grants.classification_max_rank IS
  'public=0, internal=1, confidential=2, restricted=3; compare integer ranks.';
