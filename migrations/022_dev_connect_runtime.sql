-- Dev candidate; requires approved migration deployment and worker identity.
BEGIN;
SET LOCAL search_path=pg_catalog;
ALTER TABLE dumich_connect.connections ADD COLUMN external_id text CHECK(length(external_id) BETWEEN 1 AND 200),
 ADD COLUMN settings jsonb NOT NULL DEFAULT '{}'::jsonb,
 ADD COLUMN health jsonb NOT NULL DEFAULT '{}'::jsonb,
 ADD COLUMN checked_at timestamptz;
ALTER TABLE dumich_connect.connections ADD CONSTRAINT supported_provider CHECK(provider IN ('iiko','premium_bonus','remarked','telegram','yougile','gmail','google_drive'));
CREATE UNIQUE INDEX connect_iiko_mapping_unique ON dumich_connect.connections(tenant_id,external_id) WHERE provider='iiko' AND state<>'disabled';
CREATE UNIQUE INDEX connect_remarked_mapping_unique ON dumich_connect.connections(tenant_id,external_id) WHERE provider='remarked' AND state<>'disabled';
CREATE TABLE dumich_connect.schedules(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,actor_id text NOT NULL,
 interval_minutes integer NOT NULL CHECK(interval_minutes BETWEEN 60 AND 10080),
 enabled boolean NOT NULL DEFAULT false,next_at timestamptz NOT NULL,
 claim_id uuid,claim_until timestamptz,failures integer NOT NULL DEFAULT 0 CHECK(failures>=0),
 PRIMARY KEY(tenant_id,connection_id),FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id) ON DELETE CASCADE);
CREATE TABLE dumich_connect.events(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,event_id uuid NOT NULL,actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('save','pause','resume','disconnect','check','schedule','sync')),
 outcome text NOT NULL CHECK(outcome IN ('success','error','cancelled')),
 error_code text CHECK(error_code IN ('AUTH_DENIED','RATE_LIMIT','UPSTREAM_UNAVAILABLE','PERMISSION_UNVERIFIED','VAULT_UNAVAILABLE','INVALID_RESPONSE')),
 occurred_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,event_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id));
CREATE TABLE dumich_connect.sync_snapshots(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,period_start date NOT NULL,period_end date NOT NULL,
 revision bigint NOT NULL,report jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,connection_id,period_start,period_end),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id));
CREATE ROLE dumich_connect_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
CREATE ROLE dumich_connect_due_reader NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
CREATE ROLE dumich_connect_scheduler NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_connect,dumich_org,public TO dumich_connect_runtime;
GRANT SELECT(tenant_id,auth_user_id,role,status) ON public.dumrauf_auth_memberships TO dumich_connect_runtime;
CREATE POLICY connect_runtime_member ON public.dumrauf_auth_memberships FOR SELECT TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true) AND auth_user_id=current_setting('app.actor_id',true));
GRANT SELECT ON dumich_org.objects TO dumich_connect_runtime;
CREATE POLICY connect_runtime_objects ON dumich_org.objects FOR SELECT TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true));
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['connections','credentials','schedules','events','sync_snapshots'] LOOP
 EXECUTE format('ALTER TABLE dumich_connect.%I ENABLE ROW LEVEL SECURITY',tab);
 EXECUTE format('ALTER TABLE dumich_connect.%I FORCE ROW LEVEL SECURITY',tab);
 EXECUTE format('REVOKE ALL ON dumich_connect.%I FROM PUBLIC,dumich_app_dev',tab);
 EXECUTE format('CREATE POLICY runtime_scope ON dumich_connect.%I TO dumich_connect_runtime USING (tenant_id=current_setting(''app.tenant_id'',true)) WITH CHECK (tenant_id=current_setting(''app.tenant_id'',true))',tab);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE ON dumich_connect.connections,dumich_connect.schedules,dumich_connect.sync_snapshots TO dumich_connect_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON dumich_connect.credentials TO dumich_connect_runtime;
GRANT SELECT,INSERT ON dumich_connect.events TO dumich_connect_runtime;

-- Only the trusted application runtime calls these functions. No direct credential table grant.
CREATE FUNCTION dumich_connect.manage(op text,k uuid,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
 r dumich_connect.connections%ROWTYPE; s dumich_connect.schedules%ROWTYPE; result jsonb;
 event_action text; event_outcome text:='success'; err text; rev bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF op='list' THEN
  RETURN jsonb_build_object('objects',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',object_id,'name',name,'timezone',timezone) ORDER BY name) FROM dumich_org.objects WHERE tenant_id=t AND active),'[]'::jsonb),
  'connections',COALESCE((SELECT jsonb_agg(to_jsonb(c)-'tenant_id'||jsonb_build_object('configured',EXISTS(SELECT 1 FROM dumich_connect.credentials v WHERE v.tenant_id=t AND v.connection_id=c.connection_id),'schedule',(SELECT to_jsonb(sc)-'tenant_id'-'actor_id'-'claim_id'-'claim_until' FROM dumich_connect.schedules sc WHERE sc.tenant_id=t AND sc.connection_id=c.connection_id)) ORDER BY c.label) FROM dumich_connect.connections c WHERE c.tenant_id=t),'[]'::jsonb),
  'events',COALESCE((SELECT jsonb_agg(to_jsonb(e)-'tenant_id' ORDER BY e.occurred_at DESC) FROM (SELECT * FROM dumich_connect.events WHERE tenant_id=t ORDER BY occurred_at DESC LIMIT 100)e),'[]'::jsonb));
 END IF;
 SELECT * INTO r FROM dumich_connect.connections WHERE tenant_id=t AND connection_id=k FOR UPDATE;
 IF op='save' AND NOT FOUND THEN
  IF (b->>'revision')::bigint IS DISTINCT FROM 0 OR b->'envelope' IS NULL OR NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=(b->>'objectId')::uuid AND active) THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501'; END IF;
  INSERT INTO dumich_connect.connections(tenant_id,connection_id,object_id,provider,label,external_id,settings,revision)
  VALUES(t,k,(b->>'objectId')::uuid,b->>'provider',b->>'label',b->>'externalId',b->'settings',1) RETURNING * INTO r;
 ELSE
  IF r.connection_id IS NULL OR (op<>'disconnect' AND NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=r.object_id AND active)) THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501'; END IF;
  IF op NOT IN ('resolve','snapshot') AND (b->>'revision')::bigint IS DISTINCT FROM r.revision THEN RAISE EXCEPTION 'Revision changed' USING ERRCODE='40001'; END IF;
  IF op='save' THEN
   IF r.object_id IS DISTINCT FROM (b->>'objectId')::uuid OR r.provider IS DISTINCT FROM b->>'provider' THEN RAISE EXCEPTION 'Scope immutable' USING ERRCODE='22023'; END IF;
   IF b->'envelope' IS NULL AND NOT EXISTS(SELECT 1 FROM dumich_connect.credentials WHERE tenant_id=t AND connection_id=k) THEN RAISE EXCEPTION 'Credential required' USING ERRCODE='22023'; END IF;
   UPDATE dumich_connect.connections SET label=b->>'label',external_id=b->>'externalId',settings=b->'settings',revision=revision+1,enabled=false,state='unverified',health='{}',checked_at=NULL,updated_at=now() WHERE tenant_id=t AND connection_id=k RETURNING * INTO r;
  END IF;
 END IF;
 IF op='save' THEN
  IF b->'envelope' IS NOT NULL THEN
   INSERT INTO dumich_connect.credentials(tenant_id,connection_id,key_version,iv,ciphertext,tag)
   VALUES(t,k,b#>>'{envelope,keyVersion}',b#>>'{envelope,iv}',b#>>'{envelope,ciphertext}',b#>>'{envelope,tag}')
   ON CONFLICT(tenant_id,connection_id) DO UPDATE SET key_version=excluded.key_version,iv=excluded.iv,ciphertext=excluded.ciphertext,tag=excluded.tag;
  END IF;
  UPDATE dumich_connect.schedules SET enabled=false,claim_id=NULL,claim_until=NULL WHERE tenant_id=t AND connection_id=k;
  event_action:='save';
 ELSIF op IN ('pause','resume','disconnect') THEN
  IF op='resume' AND (r.state<>'verified' OR NOT EXISTS(SELECT 1 FROM dumich_connect.credentials WHERE tenant_id=t AND connection_id=k)) THEN RAISE EXCEPTION 'Verification required' USING ERRCODE='22023'; END IF;
  IF op='disconnect' THEN DELETE FROM dumich_connect.credentials WHERE tenant_id=t AND connection_id=k; END IF;
  UPDATE dumich_connect.connections SET enabled=(op='resume'),state=CASE WHEN op='disconnect' THEN 'disabled' ELSE state END,
    health=CASE WHEN op='disconnect' THEN '{}'::jsonb ELSE health END,revision=revision+1,updated_at=now() WHERE tenant_id=t AND connection_id=k;
  UPDATE dumich_connect.schedules SET enabled=false,claim_id=NULL,claim_until=NULL WHERE tenant_id=t AND connection_id=k;
  event_action:=op;
 ELSIF op='snapshot' THEN
  IF NOT r.enabled OR r.state<>'verified' OR r.provider NOT IN ('iiko','remarked') THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object('report',report,'updatedAt',updated_at) INTO result FROM dumich_connect.sync_snapshots WHERE tenant_id=t AND connection_id=k AND revision=r.revision ORDER BY period_end DESC,updated_at DESC LIMIT 1;
  RETURN result;
 ELSIF op='resolve' THEN
  IF b->>'purpose'='sync' AND (NOT r.enabled OR r.state<>'verified') THEN RAISE EXCEPTION 'Connection disabled' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object('keyVersion',key_version,'iv',iv,'ciphertext',ciphertext,'tag',tag) INTO result FROM dumich_connect.credentials WHERE tenant_id=t AND connection_id=k;
  IF result IS NULL THEN RAISE EXCEPTION 'Credential unavailable' USING ERRCODE='42501'; END IF;
  RETURN to_jsonb(r)||jsonb_build_object('envelope',result);
 ELSIF op='check' THEN
  err:=b->>'errorCode';event_outcome:=CASE WHEN b->>'verified'='true' THEN 'success' ELSE 'error' END;
  UPDATE dumich_connect.connections SET state=CASE WHEN event_outcome='success' THEN 'verified' ELSE 'error' END,health=b->'health',checked_at=now(),
    enabled=enabled AND event_outcome='success',revision=revision+1,updated_at=now() WHERE tenant_id=t AND connection_id=k;
  UPDATE dumich_connect.schedules SET enabled=enabled AND event_outcome='success',claim_id=NULL,claim_until=NULL WHERE tenant_id=t AND connection_id=k;
  event_action:='check';
 ELSIF op='schedule' THEN
  IF r.provider NOT IN ('iiko','remarked') OR NOT r.enabled OR r.state<>'verified' THEN RAISE EXCEPTION 'Sync unavailable' USING ERRCODE='22023'; END IF;
  INSERT INTO dumich_connect.schedules(tenant_id,connection_id,actor_id,interval_minutes,enabled,next_at)
  VALUES(t,k,a,(b->>'intervalMinutes')::integer,(b->>'enabled')::boolean,now())
  ON CONFLICT(tenant_id,connection_id) DO UPDATE SET actor_id=a,interval_minutes=excluded.interval_minutes,enabled=excluded.enabled,next_at=now(),claim_id=NULL,claim_until=NULL,failures=0;
  UPDATE dumich_connect.connections SET revision=revision+1,updated_at=now() WHERE tenant_id=t AND connection_id=k;
  event_action:='schedule';
 ELSIF op='claim' THEN
  IF r.provider NOT IN ('iiko','remarked') OR NOT r.enabled OR r.state<>'verified' THEN RETURN NULL; END IF;
  SELECT * INTO s FROM dumich_connect.schedules WHERE tenant_id=t AND connection_id=k FOR UPDATE;
  IF NOT FOUND OR NOT s.enabled OR s.actor_id<>a OR s.next_at>now() OR (s.claim_until IS NOT NULL AND s.claim_until>now()) THEN RETURN NULL; END IF;
  UPDATE dumich_connect.schedules SET claim_id=(b->>'claimId')::uuid,claim_until=now()+interval '5 minutes' WHERE tenant_id=t AND connection_id=k;
  RETURN jsonb_build_object('revision',r.revision,'timezone',(SELECT timezone FROM dumich_org.objects WHERE tenant_id=t AND object_id=r.object_id));
 ELSIF op='sync' THEN
  SELECT * INTO s FROM dumich_connect.schedules WHERE tenant_id=t AND connection_id=k FOR UPDATE;
  IF NOT FOUND OR s.claim_id IS DISTINCT FROM (b->>'claimId')::uuid OR s.claim_until<=now() OR NOT s.enabled OR s.actor_id<>a OR NOT r.enabled OR r.state<>'verified' THEN RAISE EXCEPTION 'Claim expired' USING ERRCODE='40001'; END IF;
  err:=b->>'errorCode';event_outcome:=CASE WHEN err IS NULL THEN 'success' ELSE 'error' END;
  IF err IS NULL THEN
   INSERT INTO dumich_connect.sync_snapshots(tenant_id,connection_id,period_start,period_end,revision,report)
   VALUES(t,k,(b->>'start')::date,(b->>'end')::date,r.revision,b->'report')
   ON CONFLICT(tenant_id,connection_id,period_start,period_end) DO UPDATE SET report=excluded.report,revision=excluded.revision,updated_at=now();
  END IF;
  UPDATE dumich_connect.schedules SET failures=CASE WHEN err IS NULL THEN 0 ELSE least(failures+1,20) END,
   next_at=now()+make_interval(mins=>CASE WHEN err IS NULL THEN interval_minutes ELSE least(interval_minutes,60*(1+failures)) END),
   claim_id=NULL,claim_until=NULL WHERE tenant_id=t AND connection_id=k;
  event_action:='sync';
 ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023';
 END IF;
 INSERT INTO dumich_connect.events(tenant_id,connection_id,event_id,actor_id,action,outcome,error_code)
 VALUES(t,k,gen_random_uuid(),a,event_action,event_outcome,err);
 RETURN jsonb_build_object('ok',true,'connectionId',k);
END $$;
ALTER FUNCTION dumich_connect.manage(text,uuid,jsonb) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.manage(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.manage(text,uuid,jsonb) TO dumich_app_dev;
-- Scheduler can enumerate due metadata only, never read credentials or change state directly.
GRANT USAGE ON SCHEMA dumich_connect TO dumich_connect_due_reader,dumich_connect_scheduler;
GRANT USAGE ON SCHEMA public,dumich_org TO dumich_connect_due_reader;
GRANT SELECT(tenant_id,auth_user_id,status,role) ON public.dumrauf_auth_memberships TO dumich_connect_due_reader;
CREATE POLICY due_members ON public.dumrauf_auth_memberships FOR SELECT TO dumich_connect_due_reader USING(true);
GRANT SELECT(tenant_id,object_id,active) ON dumich_org.objects TO dumich_connect_due_reader;
CREATE POLICY due_objects ON dumich_org.objects FOR SELECT TO dumich_connect_due_reader USING(true);
GRANT SELECT(tenant_id,connection_id,object_id,provider,enabled,state) ON dumich_connect.connections TO dumich_connect_due_reader;
CREATE POLICY due_connections ON dumich_connect.connections FOR SELECT TO dumich_connect_due_reader USING(true);
GRANT SELECT(tenant_id,connection_id,actor_id,enabled,next_at,claim_until) ON dumich_connect.schedules TO dumich_connect_due_reader;
CREATE POLICY due_reader ON dumich_connect.schedules FOR SELECT TO dumich_connect_due_reader USING(true);
CREATE FUNCTION dumich_connect.due_connections() RETURNS TABLE(tenant_id text,connection_id uuid,actor_id text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.tenant_id,s.connection_id,s.actor_id FROM dumich_connect.schedules s
 JOIN dumich_connect.connections c ON c.tenant_id=s.tenant_id AND c.connection_id=s.connection_id
 JOIN dumich_org.objects o ON o.tenant_id=c.tenant_id AND o.object_id=c.object_id
 WHERE s.enabled AND s.next_at<=now() AND (s.claim_until IS NULL OR s.claim_until<=now())
 AND c.enabled AND c.state='verified' AND c.provider IN ('iiko','remarked') AND o.active
 AND EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=s.tenant_id AND m.auth_user_id=s.actor_id AND m.status='active' AND m.role IN ('owner','admin'))
 ORDER BY s.next_at,s.connection_id LIMIT 25;
$$;
ALTER FUNCTION dumich_connect.due_connections() OWNER TO dumich_connect_due_reader;
REVOKE ALL ON FUNCTION dumich_connect.due_connections() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.due_connections() TO dumich_connect_scheduler;
COMMIT;
