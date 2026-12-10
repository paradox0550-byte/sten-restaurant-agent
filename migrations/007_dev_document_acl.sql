-- Candidate only. Explicit Dev branch and runtime identity approval required.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$ BEGIN
IF current_database()<>'neondb' OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='dumich_app_dev' AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Unexpected database or role'; END IF;
END $$;
CREATE SCHEMA dumich_contract;
CREATE TABLE dumich_contract.objects (
 tenant_id text NOT NULL, object_id uuid NOT NULL, PRIMARY KEY(tenant_id,object_id)
);
CREATE TABLE dumich_contract.object_memberships (
 tenant_id text NOT NULL, object_id uuid NOT NULL, actor_id text NOT NULL,
 active boolean NOT NULL DEFAULT false, PRIMARY KEY(tenant_id,object_id,actor_id),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_contract.objects
);
CREATE TABLE dumich_contract.document_clearances (
 tenant_id text NOT NULL, actor_id text NOT NULL, clearance text NOT NULL CHECK(clearance IN ('public','internal','confidential','restricted')),
 PRIMARY KEY(tenant_id,actor_id)
);
CREATE TABLE dumich_contract.documents (
 tenant_id text NOT NULL, document_id uuid NOT NULL, object_id uuid NOT NULL,
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 500),
 classification text NOT NULL CHECK(classification IN ('public','internal','confidential','restricted')),
 personal_data boolean NOT NULL DEFAULT true,
 PRIMARY KEY(tenant_id,document_id), UNIQUE(tenant_id,object_id,document_id),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_contract.objects
);
CREATE TABLE dumich_contract.document_access_grants (
 tenant_id text NOT NULL, grant_id uuid NOT NULL, scope text NOT NULL CHECK(scope IN ('tenant','object','document')),
 object_id uuid, document_id uuid, principal_type text NOT NULL CHECK(principal_type IN ('user','role')),
 principal_id text NOT NULL CHECK(length(principal_id) BETWEEN 1 AND 200),
 permission text NOT NULL CHECK(permission IN ('document.list','document.read')),
 classification_max text NOT NULL CHECK(classification_max IN ('public','internal','confidential','restricted')),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz, revoked_at timestamptz,
 created_by text NOT NULL, audit_event_id bigint NOT NULL REFERENCES public.dumrauf_runtime_audit(event_id),
 PRIMARY KEY(tenant_id,grant_id),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_contract.objects,
 FOREIGN KEY(tenant_id,object_id,document_id) REFERENCES dumich_contract.documents(tenant_id,object_id,document_id),
 CHECK((scope='tenant' AND object_id IS NULL AND document_id IS NULL) OR (scope='object' AND object_id IS NOT NULL AND document_id IS NULL) OR (scope='document' AND object_id IS NOT NULL AND document_id IS NOT NULL)),
 CHECK(expires_at IS NULL OR expires_at>created_at), CHECK(revoked_at IS NULL OR revoked_at>=created_at)
);
CREATE INDEX document_grants_lookup ON dumich_contract.document_access_grants(tenant_id,principal_type,principal_id,permission) WHERE revoked_at IS NULL;
REVOKE ALL ON SCHEMA dumich_contract FROM PUBLIC;
GRANT USAGE ON SCHEMA dumich_contract TO dumich_app_dev;
DO $$ DECLARE t text; BEGIN
FOREACH t IN ARRAY ARRAY['objects','object_memberships','document_clearances','documents','document_access_grants'] LOOP
EXECUTE format('ALTER TABLE dumich_contract.%I ENABLE ROW LEVEL SECURITY',t);
EXECUTE format('ALTER TABLE dumich_contract.%I FORCE ROW LEVEL SECURITY',t);
EXECUTE format('CREATE POLICY tenant_read ON dumich_contract.%I FOR SELECT TO dumich_app_dev USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),''''))',t);
EXECUTE format('REVOKE ALL ON dumich_contract.%I FROM PUBLIC,dumich_app_dev',t);
EXECUTE format('GRANT SELECT ON dumich_contract.%I TO dumich_app_dev',t);
END LOOP; END $$;
COMMIT;
