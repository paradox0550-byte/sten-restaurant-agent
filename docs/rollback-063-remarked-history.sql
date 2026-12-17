-- Reviewed rollback for Dev 063; preserves the generation column and all stored rows.
-- Stop synchronization and restore the preceding application revision first.
-- This restores the legacy revision-scoped behavior. It does NOT remove the backup
-- or destroy newer data. Re-activation requires a reviewed forward migration.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('dumich_connect.marketing_history_requests') IS NOT NULL THEN
  ALTER TABLE dumich_connect.marketing_history_days DISABLE TRIGGER history_request_progress;
  ALTER TABLE dumich_connect.schedules DISABLE TRIGGER history_request_continue;
 END IF;
END $$;
ALTER TABLE dumich_connect.connections DISABLE TRIGGER remarked_history_generation;
ALTER TABLE dumich_connect.credentials DISABLE TRIGGER remarked_history_credentials;
DO $owner$
DECLARE role_name constant name:='dumich_connect_runtime'; admin_name name:=current_user;
 can_set boolean; self_grant boolean; can_create boolean; fn regprocedure;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=role_name AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Unexpected function owner'; END IF;
 FOREACH fn IN ARRAY ARRAY['dumich_connect.history_write(uuid,bigint,date,date,jsonb)'::regprocedure,'dumich_connect.history_coverage(uuid,bigint,date,date)'::regprocedure,'dumich_connect.history_read(uuid,bigint,date,date)'::regprocedure] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=fn AND proowner=role_name::regrole AND prosecdef) THEN RAISE EXCEPTION 'Unexpected function owner'; END IF;
 END LOOP;
 can_set:=pg_has_role(admin_name,role_name,'SET');
 can_create:=has_schema_privilege(role_name,'dumich_connect','CREATE');
 IF NOT can_set THEN
  SELECT EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=role_name::regrole AND member=admin_name::regrole AND grantor=admin_name::regrole) INTO self_grant;
  EXECUTE format('GRANT %I TO %I WITH SET TRUE%s',role_name,admin_name,CASE WHEN self_grant THEN '' ELSE ', INHERIT FALSE' END);
 END IF;
 IF NOT can_create THEN EXECUTE format('GRANT CREATE ON SCHEMA dumich_connect TO %I',role_name); END IF;
 EXECUTE format('SET LOCAL ROLE %I',role_name);
 EXECUTE $ddl$CREATE OR REPLACE FUNCTION dumich_connect.history_write(k uuid,r bigint,s date,e date,records jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 IF s IS NULL OR e IS NULL OR e<s OR e-s>30 OR e>= (now() AT TIME ZONE 'Europe/Moscow')::date OR jsonb_typeof(records) IS DISTINCT FROM 'array' OR jsonb_array_length(records)>10000 THEN RAISE EXCEPTION 'Invalid history window' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||k::text,0));
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(records) AS x("purchaseId" text,"guestId" text,date date,"amountCents" bigint) WHERE x.date IS NULL OR x.date NOT BETWEEN s AND e) THEN RAISE EXCEPTION 'Invalid receipt date' USING ERRCODE='22023'; END IF;
 DELETE FROM dumich_connect.marketing_purchases WHERE tenant_id=t AND connection_id=k AND revision=r AND visit_date BETWEEN s AND e;
 INSERT INTO dumich_connect.marketing_purchases(tenant_id,connection_id,revision,purchase_id,guest_id,visit_date,amount_cents)
 SELECT t,k,r,x."purchaseId",x."guestId",x.date,x."amountCents" FROM jsonb_to_recordset(records) AS x("purchaseId" text,"guestId" text,date date,"amountCents" bigint);
 INSERT INTO dumich_connect.marketing_history_days(tenant_id,connection_id,revision,covered_date) SELECT t,k,r,s+i FROM generate_series(0,e-s) i ON CONFLICT DO NOTHING;
END $$;$ddl$;
 EXECUTE $ddl$CREATE OR REPLACE FUNCTION dumich_connect.history_coverage(k uuid,r bigint,s date,e date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 IF s IS NULL OR e IS NULL OR e<s OR e-s>364 THEN RAISE EXCEPTION 'Invalid period' USING ERRCODE='22023'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(covered_date ORDER BY covered_date) FROM dumich_connect.marketing_history_days WHERE tenant_id=t AND connection_id=k AND revision=r AND covered_date BETWEEN s AND e),'[]'::jsonb);
END $$;$ddl$;
 EXECUTE $ddl$CREATE OR REPLACE FUNCTION dumich_connect.history_read(k uuid,r bigint,s date,e date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text; result jsonb;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 IF s IS NULL OR e IS NULL OR e<s OR e-s>364 THEN RAISE EXCEPTION 'Invalid period' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM dumich_connect.marketing_purchases WHERE tenant_id=t AND connection_id=k AND revision=r AND visit_date BETWEEN s AND e)>100000 THEN RAISE EXCEPTION 'Period too large' USING ERRCODE='22023'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('purchaseId',purchase_id,'guestId',guest_id,'date',visit_date,'amountCents',amount_cents)),'[]'::jsonb) INTO result FROM dumich_connect.marketing_purchases WHERE tenant_id=t AND connection_id=k AND revision=r AND visit_date BETWEEN s AND e;
 RETURN jsonb_build_object('records',result,'covered',dumich_connect.history_coverage(k,r,s,e));
END $$;$ddl$;
 RESET ROLE;
 IF NOT can_create THEN EXECUTE format('REVOKE CREATE ON SCHEMA dumich_connect FROM %I',role_name); END IF;
 IF NOT can_set THEN
  IF self_grant THEN EXECUTE format('GRANT %I TO %I WITH SET FALSE',role_name,admin_name);
  ELSE EXECUTE format('REVOKE %I FROM %I',role_name,admin_name); END IF;
 END IF;
 IF pg_has_role(admin_name,role_name,'SET')<>can_set OR has_schema_privilege(role_name,'dumich_connect','CREATE')<>can_create THEN RAISE EXCEPTION 'ACL not restored'; END IF;
END $owner$;
DO $owner$
DECLARE role_name constant name:='dumich_status_reader'; admin_name name:=current_user;
 can_set boolean; self_grant boolean; can_create boolean; fn regprocedure;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=role_name AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Unexpected function owner'; END IF;
 FOREACH fn IN ARRAY ARRAY['dumich_connect.connection_facts(jsonb)'::regprocedure] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=fn AND proowner=role_name::regrole AND prosecdef) THEN RAISE EXCEPTION 'Unexpected function owner'; END IF;
 END LOOP;
 can_set:=pg_has_role(admin_name,role_name,'SET');
 can_create:=has_schema_privilege(role_name,'dumich_connect','CREATE');
 IF NOT can_set THEN
  SELECT EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=role_name::regrole AND member=admin_name::regrole AND grantor=admin_name::regrole) INTO self_grant;
  EXECUTE format('GRANT %I TO %I WITH SET TRUE%s',role_name,admin_name,CASE WHEN self_grant THEN '' ELSE ', INHERIT FALSE' END);
 END IF;
 IF NOT can_create THEN EXECUTE format('GRANT CREATE ON SCHEMA dumich_connect TO %I',role_name); END IF;
 EXECUTE format('SET LOCAL ROLE %I',role_name);
 EXECUTE $ddl$DO $facts$
DECLARE d text;
BEGIN
 d:=pg_get_functiondef('dumich_connect.connection_facts(jsonb)'::regprocedure);
 d:=replace(d,'h.revision=c.history_revision','h.revision=c.revision');
 d:=replace(d,'''syncAt'',CASE WHEN c.provider=''remarked'' THEN (SELECT max(h.updated_at) FROM dumich_connect.marketing_history_days h WHERE h.tenant_id=t AND h.connection_id=c.connection_id AND h.revision=c.revision) ELSE s.synced END,''through'',CASE WHEN c.provider=''remarked'' THEN (SELECT max(h.covered_date) FROM dumich_connect.marketing_history_days h WHERE h.tenant_id=t AND h.connection_id=c.connection_id AND h.revision=c.revision) ELSE s.last_day END','''syncAt'',s.synced,''through'',s.last_day');
 EXECUTE d;
END $facts$;$ddl$;
 RESET ROLE;
 IF NOT can_create THEN EXECUTE format('REVOKE CREATE ON SCHEMA dumich_connect FROM %I',role_name); END IF;
 IF NOT can_set THEN
  IF self_grant THEN EXECUTE format('GRANT %I TO %I WITH SET FALSE',role_name,admin_name);
  ELSE EXECUTE format('REVOKE %I FROM %I',role_name,admin_name); END IF;
 END IF;
 IF pg_has_role(admin_name,role_name,'SET')<>can_set OR has_schema_privilege(role_name,'dumich_connect','CREATE')<>can_create THEN RAISE EXCEPTION 'ACL not restored'; END IF;
END $owner$;
REVOKE UPDATE(updated_at) ON dumich_connect.marketing_history_days FROM dumich_connect_runtime;
REVOKE SELECT(updated_at) ON dumich_connect.marketing_history_days FROM dumich_status_reader;
COMMIT;
