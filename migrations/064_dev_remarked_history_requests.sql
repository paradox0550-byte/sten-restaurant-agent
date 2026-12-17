-- Queue history work where the existing pseudonymization key lives: the worker.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE dumich_connect.marketing_history_requests (
 tenant_id text NOT NULL,
 connection_id uuid NOT NULL,
 generation bigint NOT NULL,
 period_start date NOT NULL,
 period_end date NOT NULL,
 mode text NOT NULL CHECK(mode IN ('load','repair','refresh')),
 status text NOT NULL CHECK(status IN ('pending','complete','cancelled')),
 requested_by text NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz,
 PRIMARY KEY(tenant_id,connection_id,generation),
 FOREIGN KEY (tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id) ON DELETE CASCADE,
 CHECK(period_end>=period_start AND period_end-period_start<=364)
);
ALTER TABLE dumich_connect.marketing_history_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_history_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.marketing_history_requests FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON dumich_connect.marketing_history_requests TO dumich_connect_runtime;
CREATE POLICY history_request_runtime ON dumich_connect.marketing_history_requests TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='dumich_backup_read') THEN
  GRANT SELECT ON dumich_connect.marketing_history_requests TO dumich_backup_read;
 END IF;
END $$;

CREATE FUNCTION dumich_connect.history_request(k uuid,r bigint,s date,e date,m text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text; a text:=current_setting('app.actor_id',true); g bigint; days jsonb; q dumich_connect.marketing_history_requests%ROWTYPE; queued boolean:=false;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 IF m IS NULL OR m NOT IN ('load','repair','refresh','status') OR s IS NULL OR e IS NULL OR e<s OR e-s>364 OR e>=(now() AT TIME ZONE 'Europe/Moscow')::date OR (m='refresh' AND e<>s) THEN RAISE EXCEPTION 'Invalid history request' USING ERRCODE='22023'; END IF;
 SELECT history_revision INTO STRICT g FROM dumich_connect.connections WHERE tenant_id=t AND connection_id=k;
 days:=dumich_connect.history_coverage(k,r,s,e);
 IF m='status' THEN
  SELECT * INTO q FROM dumich_connect.marketing_history_requests WHERE tenant_id=t AND connection_id=k AND generation=g;
  RETURN CASE WHEN q.connection_id IS NULL THEN NULL ELSE jsonb_build_object('status',q.status,'start',q.period_start,'end',q.period_end,'mode',q.mode,'requestedAt',q.requested_at,'finishedAt',q.finished_at) END;
 END IF;
 IF m<>'refresh' AND jsonb_array_length(days)=e-s+1 THEN
  RETURN jsonb_build_object('queued',false,'coverage',jsonb_build_object('coveredDays',jsonb_array_length(days),'expectedDays',e-s+1,'complete',true));
 END IF;
 PERFORM 1 FROM dumich_connect.schedules sc WHERE sc.tenant_id=t AND sc.connection_id=k AND sc.enabled
 AND EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships mem WHERE mem.tenant_id=t AND mem.auth_user_id=sc.actor_id AND mem.status='active' AND mem.role IN ('owner','admin')) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'An enabled authorized sync schedule is required' USING ERRCODE='22023'; END IF;
 SELECT * INTO q FROM dumich_connect.marketing_history_requests WHERE tenant_id=t AND connection_id=k AND generation=g FOR UPDATE;
 IF FOUND AND q.status='pending' THEN
  IF q.period_start<>s OR q.period_end<>e OR (q.mode='refresh')<>(m='refresh') THEN RAISE EXCEPTION 'Another history request is pending' USING ERRCODE='40001'; END IF;
 ELSE
  INSERT INTO dumich_connect.marketing_history_requests(tenant_id,connection_id,generation,period_start,period_end,mode,status,requested_by,requested_at,finished_at)
  VALUES(t,k,g,s,e,m,'pending',a,now(),NULL)
  ON CONFLICT(tenant_id,connection_id,generation) DO UPDATE SET period_start=excluded.period_start,period_end=excluded.period_end,mode=excluded.mode,status='pending',requested_by=excluded.requested_by,requested_at=excluded.requested_at,finished_at=NULL;
  queued:=true;
 END IF;
 UPDATE dumich_connect.schedules SET next_at=least(next_at,now()) WHERE tenant_id=t AND connection_id=k AND enabled AND (queued OR failures=0);
 RETURN jsonb_build_object('queued',true,'coverage',jsonb_build_object('coveredDays',jsonb_array_length(days),'expectedDays',e-s+1,'complete',jsonb_array_length(days)=e-s+1));
END $$;

CREATE FUNCTION dumich_connect.history_requested_window(k uuid,r bigint,claim uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text; a text:=current_setting('app.actor_id',true); g bigint; q dumich_connect.marketing_history_requests%ROWTYPE;
BEGIN
 IF session_user<>'dumich_sync_exec_dev' OR claim IS NULL THEN RAISE EXCEPTION 'Worker request denied' USING ERRCODE='42501'; END IF;
 t:=dumich_connect.history_guard(k,r);
 PERFORM 1 FROM dumich_connect.schedules WHERE tenant_id=t AND connection_id=k AND actor_id=a AND enabled AND claim_id=claim AND claim_until>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Worker claim denied' USING ERRCODE='42501'; END IF;
 SELECT history_revision INTO STRICT g FROM dumich_connect.connections WHERE tenant_id=t AND connection_id=k;
 SELECT * INTO q FROM dumich_connect.marketing_history_requests WHERE tenant_id=t AND connection_id=k AND generation=g AND status='pending' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=q.requested_by AND status='active' AND role IN ('owner','admin')) THEN
  UPDATE dumich_connect.marketing_history_requests SET status='cancelled',finished_at=now() WHERE tenant_id=t AND connection_id=k AND generation=g;
  RETURN NULL;
 END IF;
 RETURN jsonb_build_object('start',q.period_start,'end',q.period_end,'mode',q.mode);
END $$;

-- Progress derives from committed coverage. This trigger never sends a request or logs data.
CREATE FUNCTION dumich_connect.history_request_progress() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE dumich_connect.marketing_history_requests q SET status='complete',finished_at=now()
 WHERE q.tenant_id=NEW.tenant_id AND q.connection_id=NEW.connection_id AND q.generation=NEW.revision AND q.status='pending'
 AND NEW.covered_date BETWEEN q.period_start AND q.period_end
 AND NOT EXISTS(SELECT 1 FROM generate_series(0,q.period_end-q.period_start) i WHERE NOT EXISTS(
  SELECT 1 FROM dumich_connect.marketing_history_days d WHERE d.tenant_id=q.tenant_id AND d.connection_id=q.connection_id AND d.revision=q.generation AND d.covered_date=q.period_start+i
  AND (q.mode<>'refresh' OR d.updated_at>=q.requested_at)));
 RETURN NEW;
END $$;
CREATE TRIGGER history_request_progress AFTER INSERT OR UPDATE ON dumich_connect.marketing_history_days FOR EACH ROW EXECUTE FUNCTION dumich_connect.history_request_progress();

-- Continue pending work at the existing autonomous tick cadence after a success;
-- failures retain the normal scheduler backoff. No new scheduler or service.
CREATE FUNCTION dumich_connect.history_request_continue() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.claim_id IS NOT NULL AND NEW.claim_id IS NULL AND NEW.enabled AND NEW.failures=0 AND EXISTS(
 SELECT 1 FROM dumich_connect.marketing_history_requests q JOIN dumich_connect.connections c ON c.tenant_id=q.tenant_id AND c.connection_id=q.connection_id AND c.history_revision=q.generation
 WHERE q.tenant_id=NEW.tenant_id AND q.connection_id=NEW.connection_id AND q.status='pending') THEN
  NEW.next_at:=least(NEW.next_at,now());
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER history_request_continue BEFORE UPDATE ON dumich_connect.schedules FOR EACH ROW EXECUTE FUNCTION dumich_connect.history_request_continue();
REVOKE ALL ON FUNCTION dumich_connect.history_request(uuid,bigint,date,date,text),dumich_connect.history_requested_window(uuid,bigint,uuid),dumich_connect.history_request_progress(),dumich_connect.history_request_continue() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.history_request(uuid,bigint,date,date,text) TO dumich_app_dev;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='dumich_sync_exec_dev') THEN
  GRANT EXECUTE ON FUNCTION dumich_connect.history_requested_window(uuid,bigint,uuid) TO dumich_sync_exec_dev;
 END IF;
END $$;
DO $owner$
DECLARE role_name constant name:='dumich_connect_runtime'; admin_name name:=current_user;
 can_set boolean; self_grant boolean; can_create boolean;
BEGIN
 can_set:=pg_has_role(admin_name,role_name,'SET');
 can_create:=has_schema_privilege(role_name,'dumich_connect','CREATE');
 IF NOT can_set THEN
  SELECT EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=role_name::regrole AND member=admin_name::regrole AND grantor=admin_name::regrole) INTO self_grant;
  EXECUTE format('GRANT %I TO %I WITH SET TRUE%s',role_name,admin_name,CASE WHEN self_grant THEN '' ELSE ', INHERIT FALSE' END);
 END IF;
 IF NOT can_create THEN EXECUTE format('GRANT CREATE ON SCHEMA dumich_connect TO %I',role_name); END IF;
 ALTER FUNCTION dumich_connect.history_request(uuid,bigint,date,date,text) OWNER TO dumich_connect_runtime;
 ALTER FUNCTION dumich_connect.history_requested_window(uuid,bigint,uuid) OWNER TO dumich_connect_runtime;
 IF NOT can_create THEN EXECUTE format('REVOKE CREATE ON SCHEMA dumich_connect FROM %I',role_name); END IF;
 IF NOT can_set THEN
  IF self_grant THEN EXECUTE format('GRANT %I TO %I WITH SET FALSE',role_name,admin_name);
  ELSE EXECUTE format('REVOKE %I FROM %I',role_name,admin_name); END IF;
 END IF;
 IF pg_has_role(admin_name,role_name,'SET')<>can_set OR has_schema_privilege(role_name,'dumich_connect','CREATE')<>can_create THEN RAISE EXCEPTION 'ACL not restored'; END IF;
END $owner$;
COMMIT;
