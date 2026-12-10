-- Dev candidate only. Do not apply before Runtime identity and explicit approval.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
DO $guard$
DECLARE r pg_roles%ROWTYPE; t text; a record;
BEGIN
  IF current_database() <> 'neondb' THEN RAISE EXCEPTION 'Expected neondb'; END IF;
  SELECT * INTO STRICT r FROM pg_roles WHERE rolname = 'dumich_app_dev';
  IF r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN
    RAISE EXCEPTION 'Unsafe application role';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles p WHERE p.oid <> r.oid AND pg_has_role(r.oid,p.oid,'MEMBER')) THEN
    RAISE EXCEPTION 'Unexpected application role membership';
  END IF;
  FOREACH t IN ARRAY ARRAY['dumrauf_runtime_audit','yougile_integration_audit','dumrauf_auth_memberships'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=t AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity AND c.relowner<>r.oid) THEN
      RAISE EXCEPTION 'Unexpected table security: %',t;
    END IF;
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public.%I FROM dumich_app_dev',t);
    IF t='dumrauf_auth_memberships' THEN
      EXECUTE format('REVOKE INSERT ON TABLE public.%I FROM dumich_app_dev',t);
    END IF;
    FOR a IN SELECT attname FROM pg_attribute WHERE attrelid=to_regclass(format('public.%I',t)) AND attnum>0 AND NOT attisdropped LOOP
      EXECUTE format('REVOKE UPDATE (%I), REFERENCES (%I) ON TABLE public.%I FROM dumich_app_dev',a.attname,a.attname,t);
      IF t='dumrauf_auth_memberships' THEN
        EXECUTE format('REVOKE INSERT (%I) ON TABLE public.%I FROM dumich_app_dev',a.attname,t);
      END IF;
    END LOOP;
    IF NOT has_table_privilege(r.oid,to_regclass(format('public.%I',t)),'SELECT')
       OR has_table_privilege(r.oid,to_regclass(format('public.%I',t)),'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
       OR has_any_column_privilege(r.oid,to_regclass(format('public.%I',t)),'UPDATE,REFERENCES')
       OR (t='dumrauf_auth_memberships' AND has_any_column_privilege(r.oid,to_regclass(format('public.%I',t)),'INSERT'))
       OR (t<>'dumrauf_auth_memberships' AND NOT has_table_privilege(r.oid,to_regclass(format('public.%I',t)),'INSERT')) THEN
      RAISE EXCEPTION 'Effective privilege postcondition failed: %',t;
    END IF;
  END LOOP;
END
$guard$;
COMMIT;
