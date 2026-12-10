-- REVIEWED DRAFT ONLY; separate execution approval required.
-- Independently verify project rough-cherry-52252655 / branch br-icy-union-bg1psn45.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
DO $guard$ BEGIN
 IF current_database() <> 'neondb' OR current_user <> 'dumich_probe_ro' OR session_user <> 'dumich_probe_ro' THEN RAISE EXCEPTION 'Unexpected connection context'; END IF;
END $guard$;
SELECT n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity,pg_get_userbyid(c.relowner) AS owner,pg_has_role('dumich_app_dev',c.relowner,'MEMBER') AS owner_member FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','dumich_contract') AND c.relkind IN ('r','p');
SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname IN ('public','dumich_contract');
SELECT rolname,rolsuper,rolbypassrls FROM pg_roles WHERE rolname='dumich_app_dev';
ROLLBACK;
-- Catalog evidence only. Real tenant isolation requires separately approved runtime tests.
