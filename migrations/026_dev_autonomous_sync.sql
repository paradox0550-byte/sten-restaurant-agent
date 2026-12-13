-- Independent Dev candidate after 022/023; 024/025 required only for those providers.
BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE ROLE dumich_engine_internal NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
CREATE ROLE dumich_engine_worker NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_connect,dumich_org,public TO dumich_engine_internal;
GRANT USAGE ON SCHEMA dumich_connect TO dumich_engine_worker;
CREATE TABLE dumich_connect.engine_control(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 run_id uuid,lease_until timestamptz,started_at timestamptz);
INSERT INTO dumich_connect.engine_control(singleton) VALUES(true);
CREATE TABLE dumich_connect.engine_runs(
 run_id uuid PRIMARY KEY,started_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,
 status text NOT NULL CHECK(status IN ('running','success','partial','failed','expired')),
 summary jsonb NOT NULL DEFAULT '{}'::jsonb);
CREATE TABLE dumich_connect.health_observations(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,revision bigint NOT NULL,
 status text NOT NULL CHECK(status IN ('healthy','error','unverified')),
 error_code text CHECK(error_code IN ('AUTH_DENIED','RATE_LIMIT','UPSTREAM_UNAVAILABLE','PERMISSION_UNVERIFIED','VAULT_UNAVAILABLE','INVALID_RESPONSE')),
 checked_at timestamptz NOT NULL DEFAULT now(),next_at timestamptz NOT NULL,
 failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 10),
 PRIMARY KEY(tenant_id,connection_id),FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id));
DO $$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['engine_control','engine_runs','health_observations'] LOOP
 EXECUTE format('ALTER TABLE dumich_connect.%I ENABLE ROW LEVEL SECURITY',n);
 EXECUTE format('ALTER TABLE dumich_connect.%I FORCE ROW LEVEL SECURITY',n);
 EXECUTE format('REVOKE ALL ON dumich_connect.%I FROM PUBLIC,dumich_app_dev,dumich_engine_worker',n);
 EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON dumich_connect.%I TO dumich_engine_internal',n);
 EXECUTE format('CREATE POLICY engine_internal ON dumich_connect.%I TO dumich_engine_internal USING(true) WITH CHECK(true)',n);
 END LOOP;
END $$;
GRANT SELECT(tenant_id,connection_id,object_id,provider,enabled,state,revision,checked_at) ON dumich_connect.connections TO dumich_engine_internal;
CREATE POLICY engine_connection_read ON dumich_connect.connections FOR SELECT TO dumich_engine_internal USING(true);
GRANT SELECT(tenant_id,object_id,active) ON dumich_org.objects TO dumich_engine_internal;
CREATE POLICY engine_object_read ON dumich_org.objects FOR SELECT TO dumich_engine_internal USING(true);
GRANT SELECT(tenant_id,auth_user_id,role,status) ON public.dumrauf_auth_memberships TO dumich_engine_internal;
CREATE POLICY engine_membership_read ON public.dumrauf_auth_memberships FOR SELECT TO dumich_engine_internal USING(true);
GRANT SELECT(tenant_id,connection_id,actor_id,action,outcome,error_code,occurred_at) ON dumich_connect.events TO dumich_engine_internal;
CREATE POLICY engine_event_read ON dumich_connect.events FOR SELECT TO dumich_engine_internal USING(true);
GRANT SELECT(tenant_id,connection_id,enabled,next_at,failures) ON dumich_connect.schedules TO dumich_engine_internal;
CREATE POLICY engine_schedule_read ON dumich_connect.schedules FOR SELECT TO dumich_engine_internal USING(true);
CREATE INDEX engine_events_recent ON dumich_connect.events(tenant_id,connection_id,action,occurred_at DESC);
-- Lease is a durable row, not a session-level advisory lock (safe with transaction pooling).
CREATE FUNCTION dumich_connect.engine_lease(op text,k uuid,s text DEFAULT NULL,b jsonb DEFAULT '{}'::jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r dumich_connect.engine_control%ROWTYPE;
BEGIN
 IF k IS NULL THEN RETURN false;END IF;
 SELECT * INTO r FROM dumich_connect.engine_control WHERE singleton FOR UPDATE;
 IF op='acquire' THEN
  IF r.run_id IS NOT NULL AND r.lease_until>now() THEN RETURN false;END IF;
  IF r.run_id IS NOT NULL THEN UPDATE dumich_connect.engine_runs SET status='expired',finished_at=now() WHERE run_id=r.run_id AND status='running';END IF;
  DELETE FROM dumich_connect.engine_runs WHERE finished_at<now()-interval '30 days';
  INSERT INTO dumich_connect.engine_runs(run_id,status) VALUES(k,'running');
  UPDATE dumich_connect.engine_control SET run_id=k,lease_until=now()+interval '15 minutes',started_at=now() WHERE singleton;
  RETURN true;
 END IF;
 IF r.run_id IS DISTINCT FROM k OR r.lease_until<=now() THEN RETURN false;END IF;
 IF op='renew' THEN
  UPDATE dumich_connect.engine_control SET lease_until=now()+interval '15 minutes' WHERE singleton;RETURN true;
 ELSIF op='finish' AND s IN ('success','partial','failed') THEN
  IF jsonb_typeof(b)<>'object' OR octet_length(b::text)>4096 THEN RAISE EXCEPTION 'Invalid summary' USING ERRCODE='22023';END IF;
  UPDATE dumich_connect.engine_runs SET status=s,summary=b,finished_at=now() WHERE run_id=k AND status='running';
  UPDATE dumich_connect.engine_control SET run_id=NULL,lease_until=NULL,started_at=NULL WHERE singleton;RETURN true;
 ELSE RETURN false;END IF;
END $$;
ALTER FUNCTION dumich_connect.engine_lease(text,uuid,text,jsonb) OWNER TO dumich_engine_internal;
REVOKE ALL ON FUNCTION dumich_connect.engine_lease(text,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.engine_lease(text,uuid,text,jsonb) TO dumich_engine_worker;
-- Explicit latest successful manual check actor; no guessed owner or service actor.
CREATE FUNCTION dumich_connect.engine_health_due(k uuid,allow_iiko boolean,allow_remarked boolean,allow_telegram boolean,allow_yougile boolean)
RETURNS TABLE(tenant_id text,connection_id uuid,provider text,revision bigint,actor_id text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT c.tenant_id,c.connection_id,c.provider,c.revision,e.actor_id
 FROM dumich_connect.connections c JOIN dumich_org.objects o ON o.tenant_id=c.tenant_id AND o.object_id=c.object_id
 JOIN LATERAL(SELECT v.actor_id FROM dumich_connect.events v WHERE v.tenant_id=c.tenant_id AND v.connection_id=c.connection_id AND v.action='check' AND v.outcome='success' ORDER BY v.occurred_at DESC LIMIT 1)e ON true
 JOIN public.dumrauf_auth_memberships m ON m.tenant_id=c.tenant_id AND m.auth_user_id=e.actor_id AND m.status='active' AND m.role IN ('owner','admin')
 LEFT JOIN dumich_connect.health_observations h ON h.tenant_id=c.tenant_id AND h.connection_id=c.connection_id AND h.revision=c.revision
 WHERE EXISTS(SELECT 1 FROM dumich_connect.engine_control WHERE singleton AND run_id=k AND lease_until>now())
 AND c.enabled AND c.state='verified' AND o.active AND (h.next_at IS NULL OR h.next_at<=now())
 AND ((allow_iiko AND c.provider='iiko') OR (allow_remarked AND c.provider='remarked') OR (allow_telegram AND c.provider='telegram') OR (allow_yougile AND c.provider='yougile'))
 ORDER BY COALESCE(h.next_at,c.checked_at,'-infinity'::timestamptz),c.tenant_id,c.connection_id LIMIT 1;
$$;
ALTER FUNCTION dumich_connect.engine_health_due(uuid,boolean,boolean,boolean,boolean) OWNER TO dumich_engine_internal;
REVOKE ALL ON FUNCTION dumich_connect.engine_health_due(uuid,boolean,boolean,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.engine_health_due(uuid,boolean,boolean,boolean,boolean) TO dumich_engine_worker;
CREATE FUNCTION dumich_connect.engine_health_finish(k uuid,t text,c uuid,rev bigint,a text,s text,err text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 -- Fence writes with the current lease, membership and connection revision.
 IF NOT EXISTS(SELECT 1 FROM dumich_connect.engine_control WHERE singleton AND run_id=k AND lease_until>now() FOR UPDATE) THEN RETURN false;END IF;
 IF s IS NULL OR s NOT IN ('healthy','error','unverified') OR (s='healthy')<>(err IS NULL) THEN RAISE EXCEPTION 'Invalid observation' USING ERRCODE='22023';END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_connect.connections x JOIN dumich_org.objects o ON o.tenant_id=x.tenant_id AND o.object_id=x.object_id WHERE x.tenant_id=t AND x.connection_id=c AND x.revision=rev AND x.enabled AND x.state='verified' AND o.active)
 OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=t AND m.auth_user_id=a AND m.status='active' AND m.role IN ('owner','admin')) THEN RETURN false;END IF;
 SELECT failures INTO n FROM dumich_connect.health_observations WHERE tenant_id=t AND connection_id=c AND revision=rev;
 n:=CASE WHEN s='healthy' THEN 0 ELSE least(COALESCE(n,0)+1,10) END;
 INSERT INTO dumich_connect.health_observations(tenant_id,connection_id,revision,status,error_code,next_at,failures)
 VALUES(t,c,rev,s,err,now()+make_interval(mins=>CASE WHEN s='healthy' THEN 360 ELSE least(1440,15*(2^n)::integer) END),n)
 ON CONFLICT(tenant_id,connection_id) DO UPDATE SET revision=excluded.revision,status=excluded.status,error_code=excluded.error_code,checked_at=now(),next_at=excluded.next_at,failures=excluded.failures;
 RETURN true;
END $$;
ALTER FUNCTION dumich_connect.engine_health_finish(uuid,text,uuid,bigint,text,text,text) OWNER TO dumich_engine_internal;
REVOKE ALL ON FUNCTION dumich_connect.engine_health_finish(uuid,text,uuid,bigint,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.engine_health_finish(uuid,text,uuid,bigint,text,text,text) TO dumich_engine_worker;
-- Narrow tenant status view: no global worker run or other tenant data.
CREATE FUNCTION dumich_connect.engine_status() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true);a text:=current_setting('app.actor_id',true);r jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('connectionId',c.connection_id,'objectId',c.object_id,'provider',c.provider,'enabled',c.enabled,'connectionState',c.state,'manualCheckedAt',c.checked_at,
 'observation',CASE WHEN h.connection_id IS NULL THEN NULL ELSE to_jsonb(h)-'tenant_id'-'connection_id' END,
 'lastSync',CASE WHEN e.occurred_at IS NULL THEN NULL ELSE jsonb_build_object('at',e.occurred_at,'outcome',e.outcome,'errorCode',e.error_code) END,
 'schedule',CASE WHEN sc.connection_id IS NULL THEN NULL ELSE jsonb_build_object('enabled',sc.enabled,'nextAt',sc.next_at,'failures',sc.failures) END) ORDER BY c.provider,c.connection_id),'[]'::jsonb) INTO r
 FROM dumich_connect.connections c LEFT JOIN dumich_connect.health_observations h ON h.tenant_id=c.tenant_id AND h.connection_id=c.connection_id AND h.revision=c.revision
 LEFT JOIN dumich_connect.schedules sc ON sc.tenant_id=c.tenant_id AND sc.connection_id=c.connection_id
 LEFT JOIN LATERAL(SELECT v.occurred_at,v.outcome,v.error_code FROM dumich_connect.events v WHERE v.tenant_id=c.tenant_id AND v.connection_id=c.connection_id AND v.action='sync' ORDER BY v.occurred_at DESC LIMIT 1)e ON true
 WHERE c.tenant_id=t;
 RETURN jsonb_build_object('connections',r,'observedAt',now());
END $$;
ALTER FUNCTION dumich_connect.engine_status() OWNER TO dumich_engine_internal;
REVOKE ALL ON FUNCTION dumich_connect.engine_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.engine_status() TO dumich_app_dev;
-- Filter feature-disabled providers before limiting, avoiding starvation of enabled schedules.
CREATE FUNCTION dumich_connect.due_connections_v2(allow_iiko boolean,allow_remarked boolean,max_rows integer)
RETURNS TABLE(tenant_id text,connection_id uuid,actor_id text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.tenant_id,s.connection_id,s.actor_id FROM dumich_connect.schedules s
 JOIN dumich_connect.connections c ON c.tenant_id=s.tenant_id AND c.connection_id=s.connection_id
 JOIN dumich_org.objects o ON o.tenant_id=c.tenant_id AND o.object_id=c.object_id
 WHERE s.enabled AND s.next_at<=now() AND (s.claim_until IS NULL OR s.claim_until<=now())
 AND c.enabled AND c.state='verified' AND ((allow_iiko AND c.provider='iiko') OR (allow_remarked AND c.provider='remarked')) AND o.active
 AND EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=s.tenant_id AND m.auth_user_id=s.actor_id AND m.status='active' AND m.role IN ('owner','admin'))
 ORDER BY s.next_at,s.connection_id LIMIT greatest(1,least(25,max_rows));
$$;
ALTER FUNCTION dumich_connect.due_connections_v2(boolean,boolean,integer) OWNER TO dumich_connect_due_reader;
REVOKE ALL ON FUNCTION dumich_connect.due_connections_v2(boolean,boolean,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.due_connections_v2(boolean,boolean,integer) TO dumich_connect_scheduler;
COMMIT;
