-- Dev candidate. Requires migration 022/023 and approved host configuration.
BEGIN;
SET LOCAL search_path=pg_catalog;
ALTER TABLE dumich_connect.connections DROP CONSTRAINT supported_provider;
ALTER TABLE dumich_connect.connections ADD CONSTRAINT supported_provider CHECK(provider IN ('iiko','premium_bonus','remarked','telegram','yougile','gmail','google_drive','google_calendar'));
ALTER TABLE dumich_connect.events DROP CONSTRAINT events_action_check;
ALTER TABLE dumich_connect.events ADD CONSTRAINT events_action_check CHECK(action IN ('save','pause','resume','disconnect','check','schedule','sync','telegram_webhook','google_oauth'));
CREATE UNIQUE INDEX google_account_single_binding ON dumich_connect.connections(provider,external_id) WHERE provider IN ('gmail','google_drive','google_calendar') AND state<>'disabled';
CREATE TABLE dumich_connect.google_attempts(
 tenant_id text NOT NULL,actor_id text NOT NULL,attempt_id uuid NOT NULL UNIQUE,
 state_digest text NOT NULL UNIQUE CHECK(state_digest ~ '^[a-f0-9]{64}$'),
 object_id uuid NOT NULL,provider text NOT NULL CHECK(provider IN ('gmail','google_drive','google_calendar')),
 connection_id uuid NOT NULL,expected_revision bigint NOT NULL CHECK(expected_revision>=0),
 envelope jsonb NOT NULL,expires_at timestamptz NOT NULL,consumed boolean NOT NULL DEFAULT false,
 PRIMARY KEY(tenant_id,attempt_id),
 UNIQUE(tenant_id,actor_id,object_id,provider),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id)
);
ALTER TABLE dumich_connect.google_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.google_attempts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.google_attempts FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,UPDATE,DELETE ON dumich_connect.google_attempts TO dumich_connect_runtime;
CREATE POLICY google_attempt_scope ON dumich_connect.google_attempts TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE FUNCTION dumich_connect.google_flow(op text,h text,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
 q dumich_connect.google_attempts%ROWTYPE; r dumich_connect.connections%ROWTYPE;
 k uuid; o uuid; p text; rev bigint; sub text; lbl text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF h IS NULL OR h !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid state' USING ERRCODE='22023'; END IF;
 IF op='begin' THEN
  o:=(b->>'objectId')::uuid;p:=b->>'provider';
  IF p IS NULL OR p NOT IN ('gmail','google_drive','google_calendar') OR NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=o AND active) THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM dumich_connect.connections WHERE tenant_id=t AND object_id=o AND provider=p FOR UPDATE;
  k:=COALESCE(r.connection_id,gen_random_uuid());rev:=COALESCE(r.revision,0);
  -- One pending flow per actor/object/provider; completion checks connection revision.
  DELETE FROM dumich_connect.google_attempts WHERE tenant_id=t AND actor_id=a AND (expires_at<=now() OR (object_id=o AND provider=p));
  INSERT INTO dumich_connect.google_attempts(tenant_id,actor_id,attempt_id,state_digest,object_id,provider,connection_id,expected_revision,envelope,expires_at)
  VALUES(t,a,(b->>'attemptId')::uuid,h,o,p,k,rev,b->'envelope',now()+interval '10 minutes');
  RETURN jsonb_build_object('ok',true);
 END IF;
 SELECT * INTO q FROM dumich_connect.google_attempts WHERE tenant_id=t AND actor_id=a AND state_digest=h AND expires_at>now() FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=q.object_id AND active) THEN RAISE EXCEPTION 'Flow unavailable' USING ERRCODE='42501'; END IF;
 IF op='consume' THEN
  IF q.consumed THEN RAISE EXCEPTION 'Flow already consumed' USING ERRCODE='42501'; END IF;
  UPDATE dumich_connect.google_attempts SET consumed=true,envelope='{}'::jsonb WHERE tenant_id=t AND attempt_id=q.attempt_id;
  RETURN jsonb_build_object('attemptId',q.attempt_id,'objectId',q.object_id,'provider',q.provider,'connectionId',q.connection_id,'envelope',q.envelope);
 ELSIF op='complete' THEN
  IF NOT q.consumed THEN RAISE EXCEPTION 'Flow not consumed' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM dumich_connect.connections WHERE tenant_id=t AND object_id=q.object_id AND provider=q.provider FOR UPDATE;
  IF COALESCE(r.revision,0)<>q.expected_revision OR (r.connection_id IS NOT NULL AND r.connection_id<>q.connection_id) THEN RAISE EXCEPTION 'Connection changed' USING ERRCODE='40001'; END IF;
  sub:=b->>'subject';
  IF sub IS NULL OR sub !~ '^[A-Za-z0-9_-]{1,200}$' OR b->'envelope' IS NULL THEN RAISE EXCEPTION 'Invalid Google grant' USING ERRCODE='22023'; END IF;
  IF r.connection_id IS NOT NULL AND r.state<>'disabled' AND r.external_id IS DISTINCT FROM sub THEN RAISE EXCEPTION 'Disconnect old account first' USING ERRCODE='40001'; END IF;
  lbl:=CASE q.provider WHEN 'gmail' THEN 'Gmail' WHEN 'google_drive' THEN 'Google Drive' ELSE 'Google Calendar' END;
  PERFORM dumich_connect.manage('save',q.connection_id,jsonb_build_object('revision',q.expected_revision,'objectId',q.object_id,'provider',q.provider,'label',lbl,'externalId',sub,'settings','{}'::jsonb,'envelope',b->'envelope'));
  PERFORM dumich_connect.manage('check',q.connection_id,jsonb_build_object('revision',q.expected_revision+1,'verified',true,'health',b->'health'));
  PERFORM dumich_connect.manage('resume',q.connection_id,jsonb_build_object('revision',q.expected_revision+2));
  INSERT INTO dumich_connect.events(tenant_id,connection_id,event_id,actor_id,action,outcome) VALUES(t,q.connection_id,gen_random_uuid(),a,'google_oauth','success');
  DELETE FROM dumich_connect.google_attempts WHERE tenant_id=t AND attempt_id=q.attempt_id;
  RETURN jsonb_build_object('ok',true,'connectionId',q.connection_id);
 ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
END $$;
ALTER FUNCTION dumich_connect.google_flow(text,text,jsonb) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.google_flow(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.google_flow(text,text,jsonb) TO dumich_app_dev;
-- Refresh rotation and diagnostic commit are atomic and bound to connection revision.
CREATE FUNCTION dumich_connect.google_check(k uuid,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); r dumich_connect.connections%ROWTYPE; result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM dumich_connect.connections WHERE tenant_id=t AND connection_id=k AND provider IN ('gmail','google_drive','google_calendar') AND revision=(b->>'revision')::bigint FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM dumich_connect.credentials WHERE tenant_id=t AND connection_id=k) THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='40001'; END IF;
 IF b->'envelope' IS NOT NULL THEN
  UPDATE dumich_connect.credentials SET key_version=b#>>'{envelope,keyVersion}',iv=b#>>'{envelope,iv}',ciphertext=b#>>'{envelope,ciphertext}',tag=b#>>'{envelope,tag}' WHERE tenant_id=t AND connection_id=k;
 END IF;
 result:=dumich_connect.manage('check',k,b-'envelope');RETURN result;
END $$;
ALTER FUNCTION dumich_connect.google_check(uuid,jsonb) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.google_check(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.google_check(uuid,jsonb) TO dumich_app_dev;
COMMIT;
