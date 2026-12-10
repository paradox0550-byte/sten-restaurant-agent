-- REVIEWED DRAFT ONLY; separate execution approval required.
-- Independently verify project rough-cherry-52252655 / branch br-icy-union-bg1psn45.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
DO $guard$ BEGIN
 IF current_database() <> 'neondb' OR current_user <> 'dumich_probe_ro' OR session_user <> 'dumich_probe_ro' THEN RAISE EXCEPTION 'Unexpected connection context'; END IF;
END $guard$;
SELECT n.nspname,c.relname,pg_get_userbyid(c.relowner) AS owner,c.relrowsecurity,c.relforcerowsecurity,pg_has_role('dumich_app_dev',c.relowner,'MEMBER') AS owner_member,p.privilege,has_table_privilege('dumich_app_dev',c.oid,p.privilege) AS allowed FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('TRIGGER'),('MAINTAIN')) p(privilege) WHERE n.nspname='public' AND c.relname IN ('dumrauf_runtime_audit','yougile_integration_audit');
SELECT c.relname,has_any_column_privilege('dumich_app_dev',c.oid,'UPDATE') AS column_update FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('dumrauf_runtime_audit','yougile_integration_audit');
SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND has_function_privilege('dumich_app_dev',p.oid,'EXECUTE') AND has_schema_privilege('dumich_app_dev',n.oid,'USAGE');
SELECT c.relname,t.tgname,pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal;
ROLLBACK;
