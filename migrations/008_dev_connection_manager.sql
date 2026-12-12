-- DEV candidate only. Apply manually after explicit environment/role approval.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$ BEGIN
 IF current_database()<>'neondb' OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='dumich_app_dev' AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Unexpected database or runtime role'; END IF;
END $$;
CREATE TABLE public.dumich_connections (
 tenant_id text NOT NULL, provider text NOT NULL CHECK(provider IN ('telegram','yougile','iiko','premium_bonus','remarked')),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
 credential_ciphertext text,
 state text NOT NULL CHECK(state IN ('unverified','verified','error','paused','disconnected')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 checked_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,provider),
 CHECK((state='disconnected')=(credential_ciphertext IS NULL))
);
CREATE TABLE public.dumich_connection_events (
 event_id uuid PRIMARY KEY, tenant_id text NOT NULL, provider text NOT NULL, actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('save','check','pause','resume','disconnect')),
 state text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.dumich_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dumich_connections FORCE ROW LEVEL SECURITY;
ALTER TABLE public.dumich_connection_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dumich_connection_events FORCE ROW LEVEL SECURITY;
CREATE POLICY connection_tenant ON public.dumich_connections TO dumich_app_dev
 USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),''))
 WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),''));
CREATE POLICY event_tenant_read ON public.dumich_connection_events FOR SELECT TO dumich_app_dev
 USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),''));
CREATE POLICY event_tenant_insert ON public.dumich_connection_events FOR INSERT TO dumich_app_dev
 WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),''));
REVOKE ALL ON public.dumich_connections,public.dumich_connection_events FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,UPDATE ON public.dumich_connections TO dumich_app_dev;
GRANT SELECT,INSERT ON public.dumich_connection_events TO dumich_app_dev;
COMMIT;
