BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE TABLE dumich_connect.connections(
 tenant_id text NOT NULL,object_id uuid NOT NULL,connection_id uuid NOT NULL,provider text NOT NULL,
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 120),enabled boolean NOT NULL DEFAULT false,
 state text NOT NULL DEFAULT 'unverified' CHECK(state IN ('unverified','verified','error','disabled')),
 revision bigint NOT NULL DEFAULT 0,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,connection_id),UNIQUE(tenant_id,object_id,provider),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id));
CREATE TABLE dumich_connect.credentials(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,key_version text NOT NULL,iv text NOT NULL,ciphertext text NOT NULL,tag text NOT NULL,
 PRIMARY KEY(tenant_id,connection_id),FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id) ON DELETE CASCADE);
ALTER TABLE dumich_connect.connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.connections FORCE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.credentials FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.connections,dumich_connect.credentials FROM PUBLIC,dumich_app_dev;
COMMIT;
