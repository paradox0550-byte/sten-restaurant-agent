-- Only working Dev, after the application ACL check. No password or login.
DO $backup$
DECLARE n text; r record; target constant name:='dumich_backup_read';
 schemas constant text[]:=ARRAY['public','neon_auth','dumich_business','dumich_connect','dumich_identity','dumich_org','dumich_tasks','dumich_telegram'];
BEGIN
 IF current_database()<>'neondb' OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolbypassrls)
    OR EXISTS(SELECT FROM pg_roles WHERE rolname=target) THEN RAISE EXCEPTION 'unexpected context or existing role'; END IF;
 IF EXISTS(SELECT FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
  WHERE ns.nspname=ANY(schemas) AND p.prosecdef AND has_function_privilege('public',p.oid,'execute'))
 THEN RAISE EXCEPTION 'shared function privilege'; END IF;
 CREATE ROLE dumich_backup_read NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS CONNECTION LIMIT 1;
 ALTER ROLE dumich_backup_read SET default_transaction_read_only TO on;
 GRANT CONNECT ON DATABASE neondb TO dumich_backup_read;
 FOREACH n IN ARRAY schemas LOOP
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I',n,target);
 END LOOP;
 FOR r IN SELECT ns.nspname,c.relname,c.relkind FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
  WHERE ns.nspname=ANY(schemas) AND c.relkind IN ('r','p','S') LOOP
  EXECUTE format('GRANT SELECT ON %s %I.%I TO %I',CASE WHEN r.relkind='S' THEN 'SEQUENCE' ELSE 'TABLE' END,r.nspname,r.relname,target);
 END LOOP;
 IF EXISTS(SELECT FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
   WHERE ns.nspname=ANY(schemas) AND c.relkind IN ('r','p','S') AND
   (NOT has_table_privilege(target,c.oid,'SELECT') OR CASE WHEN c.relkind='S' THEN has_sequence_privilege(target,c.oid,'UPDATE,USAGE')
    ELSE has_table_privilege(target,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') END))
  OR EXISTS(SELECT FROM pg_auth_members WHERE member=target::regrole OR (roleid=target::regrole AND (set_option OR inherit_option)))
  OR EXISTS(SELECT FROM pg_namespace WHERE has_schema_privilege(target,oid,'CREATE') AND nspname NOT LIKE 'pg_%')
  OR EXISTS(SELECT FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
   WHERE ns.nspname=ANY(schemas) AND p.prosecdef AND has_function_privilege(target,p.oid,'execute'))
 THEN RAISE EXCEPTION 'unsafe role or incomplete read privileges'; END IF;
END $backup$;
