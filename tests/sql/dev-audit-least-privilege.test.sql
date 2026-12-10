-- Disposable PostgreSQL 18 only; never run against Neon.
\set ON_ERROR_STOP on
CREATE ROLE dumich_app_dev NOLOGIN;
CREATE TABLE public.dumrauf_runtime_audit (tenant_id text, payload text);
CREATE TABLE public.yougile_integration_audit (tenant_id text, payload text);
CREATE TABLE public.dumrauf_auth_memberships (tenant_id text, payload text);
DO $$ DECLARE t text; BEGIN
FOREACH t IN ARRAY ARRAY['dumrauf_runtime_audit','yougile_integration_audit','dumrauf_auth_memberships'] LOOP
EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
EXECUTE format('CREATE POLICY tenant_isolation ON public.%I USING (tenant_id=current_setting(''app.tenant_id'',true)) WITH CHECK (tenant_id=current_setting(''app.tenant_id'',true))',t);
EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO dumich_app_dev',t);
EXECUTE format('GRANT UPDATE(payload) ON public.%I TO dumich_app_dev',t);
END LOOP; END $$;
\ir ../../migrations/006_dev_audit_least_privilege.sql
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','fixture-a',false);
INSERT INTO public.dumrauf_runtime_audit VALUES ('fixture-a','seed');
INSERT INTO public.yougile_integration_audit VALUES ('fixture-a','seed');
DO $$ DECLARE t text; q text; BEGIN
FOREACH t IN ARRAY ARRAY['dumrauf_runtime_audit','yougile_integration_audit','dumrauf_auth_memberships'] LOOP
FOREACH q IN ARRAY ARRAY[format('UPDATE public.%I SET payload=''changed''',t),format('DELETE FROM public.%I',t),format('TRUNCATE public.%I',t)] LOOP
BEGIN EXECUTE q; RAISE EXCEPTION 'Unexpected success: %',q; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END LOOP; END LOOP;
BEGIN INSERT INTO public.dumrauf_auth_memberships VALUES ('fixture-a','seed'); RAISE EXCEPTION 'Membership insert succeeded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
IF (SELECT count(*) FROM public.dumrauf_runtime_audit)<>1 OR (SELECT count(*) FROM public.yougile_integration_audit)<>1 THEN RAISE EXCEPTION 'Audit read failed'; END IF;
END $$;
RESET ROLE;
