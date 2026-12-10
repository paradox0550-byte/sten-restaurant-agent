-- REVIEWED DRAFT ONLY; separate execution approval required.
-- Independently verify project rough-cherry-52252655 / branch br-icy-union-bg1psn45.
-- Execute only on actual runtime connection, not SQL Editor.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
SELECT current_database(),current_user,session_user,current_setting('transaction_read_only');
SELECT rolname,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication FROM pg_roles WHERE rolname=current_user;
DO $guard$ BEGIN
 IF current_database() <> 'neondb' OR current_user <> 'dumich_app_dev' OR session_user <> 'dumich_app_dev' THEN RAISE EXCEPTION 'Unexpected connection context'; END IF;
END $guard$;
ROLLBACK;
