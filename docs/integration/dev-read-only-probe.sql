-- DRAFT ONLY. Do not execute until separately authorized.
-- Connect using independently verified read-only role dumich_probe_ro,
-- Dev branch br-icy-union-bg1psn45, database neondb, pooled endpoint port 5432, sslmode=require.
-- Client must verify connection target; server port is not proof of proxy port.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;
DO $probe$
BEGIN
 IF current_database() <> 'neondb' OR current_user <> 'dumich_probe_ro'
 OR session_user <> 'dumich_probe_ro' OR current_setting('transaction_read_only') <> 'on'
 THEN RAISE EXCEPTION 'Unexpected probe context'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND
 (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 THEN RAISE EXCEPTION 'Privileged probe role'; END IF;
END $probe$;
SELECT current_database(), current_user, session_user, current_setting('transaction_read_only');
SELECT n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity,pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('public','dumich_contract') AND c.relkind IN ('r','p','v') ORDER BY 1,2;
SELECT n.nspname,c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull
FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('public','dumich_contract') AND c.relkind IN ('r','p','v','m','f') AND a.attnum>0 AND NOT a.attisdropped ORDER BY 1,2,a.attnum;
SELECT n.nspname,c.relname,k.conname,pg_get_constraintdef(k.oid)
FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('public','dumich_contract') ORDER BY 1,2,3;
SELECT schemaname,tablename,policyname,roles,cmd,qual,with_check FROM pg_policies
WHERE schemaname IN ('public','dumich_contract') ORDER BY 1,2,3;
SELECT n.nspname,c.relname,p.privilege,
 has_table_privilege('dumich_app_dev',c.oid,p.privilege) AS app_allowed,
 has_table_privilege(current_user,c.oid,p.privilege) AS probe_allowed
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE')) p(privilege)
WHERE n.nspname IN ('public','dumich_contract') AND c.relkind IN ('r','p') ORDER BY 1,2,3;
SELECT rolname,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication
FROM pg_roles WHERE rolname IN ('dumich_app_dev','dumich_probe_ro');
ROLLBACK;
