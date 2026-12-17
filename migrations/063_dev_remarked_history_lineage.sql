-- ReMarked 3.1: keep the current revision for authorization and an independent
-- generation for stored records. Existing historical generations stay untouched.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE dumich_connect.connections,dumich_connect.marketing_purchases,dumich_connect.marketing_history_days IN SHARE ROW EXCLUSIVE MODE;
-- Restricted logical backup within the existing database; no branch or external resource.
-- Original revision-scoped records remain in their original tables as well.
CREATE TABLE dumich_connect.marketing_purchases_backup_063 (LIKE dumich_connect.marketing_purchases INCLUDING ALL);
CREATE TABLE dumich_connect.marketing_history_days_backup_063 (LIKE dumich_connect.marketing_history_days INCLUDING ALL);
INSERT INTO dumich_connect.marketing_purchases_backup_063 SELECT * FROM dumich_connect.marketing_purchases;
INSERT INTO dumich_connect.marketing_history_days_backup_063 SELECT * FROM dumich_connect.marketing_history_days;
DO $$ BEGIN
 IF (SELECT count(*) FROM dumich_connect.marketing_purchases_backup_063)<>(SELECT count(*) FROM dumich_connect.marketing_purchases)
 OR (SELECT count(*) FROM dumich_connect.marketing_history_days_backup_063)<>(SELECT count(*) FROM dumich_connect.marketing_history_days)
 THEN RAISE EXCEPTION 'History backup inconsistent'; END IF;
END $$;
ALTER TABLE dumich_connect.marketing_purchases_backup_063 ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_purchases_backup_063 FORCE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_history_days_backup_063 ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_history_days_backup_063 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.marketing_purchases_backup_063,dumich_connect.marketing_history_days_backup_063 FROM PUBLIC;
-- Preserve the existing encrypted backup role's read-only coverage. CI creates
-- this role after migrations; live Dev already has it.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='dumich_backup_read') THEN
  GRANT SELECT ON dumich_connect.marketing_purchases_backup_063,dumich_connect.marketing_history_days_backup_063 TO dumich_backup_read;
 END IF;
END $$;
ALTER TABLE dumich_connect.connections ADD COLUMN history_revision bigint;
UPDATE dumich_connect.connections SET history_revision=revision WHERE provider='remarked';
GRANT UPDATE(updated_at) ON dumich_connect.marketing_history_days TO dumich_connect_runtime;
GRANT SELECT(updated_at) ON dumich_connect.marketing_history_days TO dumich_status_reader;
GRANT SELECT(history_revision) ON dumich_connect.connections TO dumich_status_reader;

CREATE FUNCTION dumich_connect.history_connection_generation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.provider<>'remarked' THEN NEW.history_revision:=NULL;
 ELSIF TG_OP='INSERT' THEN NEW.history_revision:=NEW.revision;
 ELSIF NEW.external_id IS DISTINCT FROM OLD.external_id OR NEW.object_id IS DISTINCT FROM OLD.object_id OR NEW.provider IS DISTINCT FROM OLD.provider THEN
  NEW.history_revision:=NEW.revision;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION dumich_connect.history_connection_generation() FROM PUBLIC;
CREATE TRIGGER remarked_history_generation BEFORE INSERT OR UPDATE ON dumich_connect.connections
 FOR EACH ROW EXECUTE FUNCTION dumich_connect.history_connection_generation();

-- Credential replacement is conservatively considered a new source, even if
-- the point number matches. Envelopes never enter analytics or logs.
CREATE FUNCTION dumich_connect.history_credential_generation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE dumich_connect.connections SET history_revision=revision
 WHERE tenant_id=NEW.tenant_id AND connection_id=NEW.connection_id AND provider='remarked';
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION dumich_connect.history_credential_generation() FROM PUBLIC;
CREATE TRIGGER remarked_history_credentials AFTER INSERT OR UPDATE ON dumich_connect.credentials
 FOR EACH ROW EXECUTE FUNCTION dumich_connect.history_credential_generation();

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
DECLARE t text; g bigint;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 SELECT history_revision INTO STRICT g FROM dumich_connect.connections WHERE tenant_id=t AND connection_id=k;
 IF g IS NULL THEN RAISE EXCEPTION 'History source unavailable' USING ERRCODE='42501'; END IF;
 IF s IS NULL OR e IS NULL OR e<s OR e-s>30 OR e>= (now() AT TIME ZONE 'Europe/Moscow')::date OR jsonb_typeof(records) IS DISTINCT FROM 'array' OR jsonb_array_length(records)>10000 THEN RAISE EXCEPTION 'Invalid history window' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||k::text,0));
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(records) AS x("purchaseId" text,"guestId" text,date date,"amountCents" bigint) WHERE x.date IS NULL OR x.date NOT BETWEEN s AND e) THEN RAISE EXCEPTION 'Invalid receipt date' USING ERRCODE='22023'; END IF;
 DELETE FROM dumich_connect.marketing_purchases WHERE tenant_id=t AND connection_id=k AND revision=g AND visit_date BETWEEN s AND e;
 INSERT INTO dumich_connect.marketing_purchases(tenant_id,connection_id,revision,purchase_id,guest_id,visit_date,amount_cents)
 SELECT t,k,g,x."purchaseId",x."guestId",x.date,x."amountCents" FROM jsonb_to_recordset(records) AS x("purchaseId" text,"guestId" text,date date,"amountCents" bigint);
 INSERT INTO dumich_connect.marketing_history_days(tenant_id,connection_id,revision,covered_date) SELECT t,k,g,s+i FROM generate_series(0,e-s) i ON CONFLICT (tenant_id,connection_id,revision,covered_date) DO UPDATE SET updated_at=now();
END $$;$ddl$;
 EXECUTE $ddl$CREATE OR REPLACE FUNCTION dumich_connect.history_coverage(k uuid,r bigint,s date,e date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text; g bigint;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 SELECT history_revision INTO STRICT g FROM dumich_connect.connections WHERE tenant_id=t AND connection_id=k;
 IF g IS NULL THEN RAISE EXCEPTION 'History source unavailable' USING ERRCODE='42501'; END IF;
 IF s IS NULL OR e IS NULL OR e<s OR e-s>364 THEN RAISE EXCEPTION 'Invalid period' USING ERRCODE='22023'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(covered_date ORDER BY covered_date) FROM dumich_connect.marketing_history_days WHERE tenant_id=t AND connection_id=k AND revision=g AND covered_date BETWEEN s AND e),'[]'::jsonb);
END $$;$ddl$;
 EXECUTE $ddl$CREATE OR REPLACE FUNCTION dumich_connect.history_read(k uuid,r bigint,s date,e date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text; g bigint; result jsonb;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 SELECT history_revision INTO STRICT g FROM dumich_connect.connections WHERE tenant_id=t AND connection_id=k;
 IF g IS NULL THEN RAISE EXCEPTION 'History source unavailable' USING ERRCODE='42501'; END IF;
 IF s IS NULL OR e IS NULL OR e<s OR e-s>364 THEN RAISE EXCEPTION 'Invalid period' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended(t||':'||k::text,0));
 IF (SELECT count(*) FROM dumich_connect.marketing_purchases WHERE tenant_id=t AND connection_id=k AND revision=g AND visit_date BETWEEN s AND e)>100000 THEN RAISE EXCEPTION 'Period too large' USING ERRCODE='22023'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('purchaseId',purchase_id,'guestId',guest_id,'date',visit_date,'amountCents',amount_cents)),'[]'::jsonb) INTO result FROM dumich_connect.marketing_purchases WHERE tenant_id=t AND connection_id=k AND revision=g AND visit_date BETWEEN s AND e;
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

-- Preserve the exact existing connection facts function and its ACL.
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
 IF position('h.revision=c.revision' IN d)=0 THEN
  RAISE EXCEPTION 'Unexpected connection facts definition; review migration';
 END IF;
 d:=replace(d,'h.revision=c.revision','h.revision=c.history_revision');
 d:=replace(d,'''syncAt'',s.synced,''through'',s.last_day', '''syncAt'',CASE WHEN c.provider=''remarked'' THEN (SELECT max(h.updated_at) FROM dumich_connect.marketing_history_days h WHERE h.tenant_id=t AND h.connection_id=c.connection_id AND h.revision=c.history_revision) ELSE s.synced END,''through'',CASE WHEN c.provider=''remarked'' THEN (SELECT max(h.covered_date) FROM dumich_connect.marketing_history_days h WHERE h.tenant_id=t AND h.connection_id=c.connection_id AND h.revision=c.history_revision) ELSE s.last_day END');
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
COMMIT;
