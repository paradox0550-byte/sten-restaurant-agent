-- REVIEWED DRAFT ONLY; separate execution approval required.
-- Independently verify project rough-cherry-52252655 / branch br-icy-union-bg1psn45.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
DO $guard$ BEGIN
 IF current_database() <> 'neondb' OR current_user <> 'neondb_owner' OR session_user <> 'neondb_owner' THEN RAISE EXCEPTION 'Unexpected connection context'; END IF;
END $guard$;
SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,rolinherit,rolconfig FROM pg_roles WHERE rolname='dumich_probe_ro';
SELECT r.rolname,pg_has_role('dumich_probe_ro',r.oid,'MEMBER') AS member FROM pg_roles r WHERE r.rolname <> 'dumich_probe_ro' AND pg_has_role('dumich_probe_ro',r.oid,'MEMBER');
SELECT datname,has_database_privilege('dumich_probe_ro',oid,'CONNECT') AS connect,has_database_privilege('dumich_probe_ro',oid,'CREATE') AS create_db_objects,has_database_privilege('dumich_probe_ro',oid,'TEMP') AS temp FROM pg_database WHERE NOT datistemplate;
SELECT nspname,has_schema_privilege('dumich_probe_ro',oid,'USAGE') AS usage,has_schema_privilege('dumich_probe_ro',oid,'CREATE') AS create_objects FROM pg_namespace;
SELECT n.nspname,c.relname,p.privilege,has_table_privilege('dumich_probe_ro',c.oid,p.privilege) AS allowed FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) p(privilege) WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND c.relkind IN ('r','p','v','m','f');
SELECT n.nspname,c.relname,p.privilege,has_any_column_privilege('dumich_probe_ro',c.oid,p.privilege) AS allowed FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) p(privilege) WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND c.relkind IN ('r','p','v','m','f');
SELECT n.nspname,c.relname,has_sequence_privilege('dumich_probe_ro',c.oid,'USAGE') AS usage,has_sequence_privilege('dumich_probe_ro',c.oid,'UPDATE') AS update_allowed FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='S';
SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND has_function_privilege('dumich_probe_ro',p.oid,'EXECUTE') AND has_schema_privilege('dumich_probe_ro',n.oid,'USAGE');
ROLLBACK;
