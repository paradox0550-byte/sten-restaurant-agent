-- CONNECT notification engine; independent of 024. Dev candidate, no live grants to login roles.
BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE ROLE dumich_notify_internal NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
CREATE ROLE dumich_notify_worker NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_connect,dumich_org,dumich_tasks,public TO dumich_notify_internal;
GRANT USAGE ON SCHEMA dumich_connect TO dumich_notify_worker;

-- Assignment epoch changes only on assignment, not ordinary status moves.
ALTER TABLE dumich_tasks.tasks ADD COLUMN notify_assignment_epoch bigint NOT NULL DEFAULT 0,
 ADD COLUMN notify_assignment_at timestamptz;
CREATE FUNCTION dumich_tasks.track_notify_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.notify_assignment_epoch:=CASE WHEN NEW.assignee_id IS NULL THEN 0 ELSE 1 END;
  NEW.notify_assignment_at:=CASE WHEN NEW.assignee_id IS NULL THEN NULL ELSE now() END;
 ELSIF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id THEN
  NEW.notify_assignment_epoch:=OLD.notify_assignment_epoch+1;
  NEW.notify_assignment_at:=CASE WHEN NEW.assignee_id IS NULL THEN NULL ELSE now() END;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER track_notify_assignment BEFORE INSERT OR UPDATE OF assignee_id ON dumich_tasks.tasks FOR EACH ROW EXECUTE FUNCTION dumich_tasks.track_notify_assignment();
REVOKE ALL ON FUNCTION dumich_tasks.track_notify_assignment() FROM PUBLIC;

CREATE TABLE dumich_connect.notify_config(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,director_id text NOT NULL,
 enabled boolean NOT NULL DEFAULT false,enabled_at timestamptz NOT NULL DEFAULT now(),
 report_time time NOT NULL DEFAULT '09:00',reminder_minutes integer NOT NULL CHECK(reminder_minutes BETWEEN 5 AND 1440),
 escalation_minutes integer NOT NULL CHECK(escalation_minutes BETWEEN 5 AND 10080),
 revision bigint NOT NULL DEFAULT 1,
 PRIMARY KEY(tenant_id,connection_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id));
CREATE TABLE dumich_connect.notify_recipients(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,actor_id text NOT NULL,
 chat_id text NOT NULL CHECK(chat_id ~ '^[1-9][0-9]{0,19}$'),opted_in boolean NOT NULL DEFAULT true,
 revision bigint NOT NULL DEFAULT 1,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,connection_id,actor_id),
 UNIQUE(tenant_id,connection_id,chat_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id));
CREATE TABLE dumich_connect.notify_codes(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,actor_id text NOT NULL,
 code_digest text NOT NULL UNIQUE CHECK(code_digest ~ '^[a-f0-9]{64}$'),
 connection_revision bigint NOT NULL,expires_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,connection_id,actor_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id));
CREATE TABLE dumich_connect.notify_queue(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),
 event_key text NOT NULL,kind text NOT NULL CHECK(kind IN ('assigned','reminder','overdue','escalation','daily_report')),
 recipient_id text NOT NULL,recipient_revision bigint NOT NULL,connection_revision bigint NOT NULL,config_revision bigint NOT NULL,
 board_id uuid,task_id uuid,local_day date,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','claimed','sent','failed','uncertain','cancelled')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),claim_id uuid,claimed_at timestamptz,
 available_at timestamptz NOT NULL DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,
 PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,connection_id,event_key),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id),
 CHECK((kind='daily_report')=(local_day IS NOT NULL)),
 CHECK((kind='daily_report')=(task_id IS NULL AND board_id IS NULL)));
CREATE INDEX notify_queue_pending ON dumich_connect.notify_queue(available_at,id) WHERE state='pending';
CREATE INDEX notify_queue_connection ON dumich_connect.notify_queue(tenant_id,connection_id,created_at DESC);
DO $$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['notify_config','notify_recipients','notify_codes','notify_queue'] LOOP
 EXECUTE format('ALTER TABLE dumich_connect.%I ENABLE ROW LEVEL SECURITY',n);
 EXECUTE format('ALTER TABLE dumich_connect.%I FORCE ROW LEVEL SECURITY',n);
 EXECUTE format('REVOKE ALL ON dumich_connect.%I FROM PUBLIC,dumich_app_dev,dumich_notify_worker',n);
 EXECUTE format('CREATE POLICY notify_internal ON dumich_connect.%I TO dumich_notify_internal USING(true) WITH CHECK(true)',n);
 EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON dumich_connect.%I TO dumich_notify_internal',n);
 END LOOP;
END $$;
-- Only fixed SECURITY DEFINER functions have access. No direct worker table grants.
GRANT SELECT(tenant_id,auth_user_id,status,role) ON public.dumrauf_auth_memberships TO dumich_notify_internal;
CREATE POLICY notify_memberships ON public.dumrauf_auth_memberships FOR SELECT TO dumich_notify_internal USING(true);
GRANT SELECT(tenant_id,object_id,name,timezone,active) ON dumich_org.objects TO dumich_notify_internal;
CREATE POLICY notify_objects ON dumich_org.objects FOR SELECT TO dumich_notify_internal USING(true);
GRANT SELECT(tenant_id,board_id,object_id) ON dumich_tasks.boards TO dumich_notify_internal;
CREATE POLICY notify_boards ON dumich_tasks.boards FOR SELECT TO dumich_notify_internal USING(true);
GRANT SELECT(tenant_id,board_id,actor_id) ON dumich_tasks.members TO dumich_notify_internal;
CREATE POLICY notify_board_members ON dumich_tasks.members FOR SELECT TO dumich_notify_internal USING(true);
GRANT SELECT(tenant_id,board_id,task_id,status,assignee_id,due_at,created_at,notify_assignment_epoch,notify_assignment_at) ON dumich_tasks.tasks TO dumich_notify_internal;
CREATE POLICY notify_tasks ON dumich_tasks.tasks FOR SELECT TO dumich_notify_internal USING(true);
GRANT SELECT(tenant_id,connection_id,object_id,provider,enabled,state,revision,external_id) ON dumich_connect.connections TO dumich_notify_internal;
CREATE POLICY notify_connections ON dumich_connect.connections FOR SELECT TO dumich_notify_internal USING(true);
GRANT SELECT(tenant_id,connection_id,bot_id,revision,secret_digest,state) ON dumich_connect.telegram_webhooks TO dumich_notify_internal;
CREATE POLICY notify_webhook ON dumich_connect.telegram_webhooks FOR SELECT TO dumich_notify_internal USING(true);
GRANT SELECT(tenant_id,connection_id,key_version,iv,ciphertext,tag) ON dumich_connect.credentials TO dumich_notify_internal;
CREATE POLICY notify_vault ON dumich_connect.credentials FOR SELECT TO dumich_notify_internal USING(true);
GRANT USAGE ON SCHEMA dumich_telegram TO dumich_notify_internal;
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_notify_internal;
CREATE POLICY notify_chats ON dumich_telegram.chats FOR SELECT TO dumich_notify_internal USING(true);

CREATE FUNCTION dumich_connect.notify_actor_allowed(t text,o uuid,a text) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=t AND m.auth_user_id=a AND m.status='active'
 AND (m.role IN ('owner','admin') OR (m.role='manager' AND EXISTS(SELECT 1 FROM dumich_tasks.boards b JOIN dumich_tasks.members bm ON bm.tenant_id=b.tenant_id AND bm.board_id=b.board_id WHERE b.tenant_id=t AND b.object_id=o AND bm.actor_id=a))));
$$;
ALTER FUNCTION dumich_connect.notify_actor_allowed(text,uuid,text) OWNER TO dumich_notify_internal;
REVOKE ALL ON FUNCTION dumich_connect.notify_actor_allowed(text,uuid,text) FROM PUBLIC;

CREATE FUNCTION dumich_connect.notify_active() RETURNS TABLE(tenant_id text,connection_id uuid,object_id uuid,connection_revision bigint,bot_id text,object_name text,timezone text)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT c.tenant_id,c.connection_id,c.object_id,c.revision,w.bot_id,o.name,o.timezone
 FROM dumich_connect.connections c JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=c.tenant_id AND w.connection_id=c.connection_id
 JOIN dumich_org.objects o ON o.tenant_id=c.tenant_id AND o.object_id=c.object_id
 JOIN dumich_telegram.chats ch ON ch.tenant_id=c.tenant_id AND ch.chat_id=c.external_id
 WHERE c.provider='telegram' AND c.enabled AND c.state='verified' AND w.state='active' AND w.revision=c.revision AND o.active AND ch.enabled AND ch.notice_confirmed
 AND EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names tz WHERE tz.name=o.timezone);
$$;
ALTER FUNCTION dumich_connect.notify_active() OWNER TO dumich_notify_internal;
REVOKE ALL ON FUNCTION dumich_connect.notify_active() FROM PUBLIC;

CREATE FUNCTION dumich_connect.notify_admin(op text,k uuid,b jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); admin boolean; r record; result jsonb; d text; en boolean; tm time; rem integer; esc integer; rev bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=t AND m.auth_user_id=a AND m.status='active' AND m.role IN ('owner','admin','manager')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 admin:=EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=t AND m.auth_user_id=a AND m.status='active' AND m.role IN ('owner','admin'));
 IF op='list' THEN
  SELECT COALESCE(jsonb_agg(jsonb_build_object('connectionId',x.connection_id,'objectId',x.object_id,'objectName',x.object_name,'botId',x.bot_id,'timezone',x.timezone,
   'optedIn',COALESCE(p.opted_in,false),'config',CASE WHEN admin THEN to_jsonb(f)-'tenant_id'-'connection_id' ELSE NULL END,
   'queue',CASE WHEN admin THEN (SELECT COALESCE(jsonb_object_agg(s.state,s.n),'{}'::jsonb) FROM (SELECT q.state,count(*) n FROM dumich_connect.notify_queue q WHERE q.tenant_id=t AND q.connection_id=x.connection_id GROUP BY q.state)s) ELSE NULL END) ORDER BY x.object_name),'[]'::jsonb) INTO result
  FROM dumich_connect.notify_active() x LEFT JOIN dumich_connect.notify_recipients p ON p.tenant_id=t AND p.connection_id=x.connection_id AND p.actor_id=a
  LEFT JOIN dumich_connect.notify_config f ON f.tenant_id=t AND f.connection_id=x.connection_id
  WHERE x.tenant_id=t AND dumich_connect.notify_actor_allowed(t,x.object_id,a);
  RETURN jsonb_build_object('admin',admin,'connections',result);
 END IF;
 IF op='stop' THEN
  -- Opt-out works even after pause, relink or loss of board membership.
  UPDATE dumich_connect.notify_recipients SET opted_in=false,revision=revision+1,updated_at=now() WHERE tenant_id=t AND connection_id=k AND actor_id=a;
  DELETE FROM dumich_connect.notify_codes WHERE tenant_id=t AND connection_id=k AND actor_id=a;
  RETURN jsonb_build_object('ok',true);
 END IF;
 IF op='disable' AND admin THEN
  UPDATE dumich_connect.notify_config SET enabled=false,revision=revision+1 WHERE tenant_id=t AND connection_id=k;
  RETURN jsonb_build_object('ok',true);
 END IF;
 SELECT * INTO r FROM dumich_connect.notify_active() x WHERE x.tenant_id=t AND x.connection_id=k;
 IF NOT FOUND OR NOT dumich_connect.notify_actor_allowed(t,r.object_id,a) THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='42501'; END IF;
 IF op='enroll' THEN
  IF b->>'digest' IS NULL OR b->>'digest' !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid code' USING ERRCODE='22023'; END IF;
  INSERT INTO dumich_connect.notify_codes(tenant_id,connection_id,actor_id,code_digest,connection_revision,expires_at)
  VALUES(t,k,a,b->>'digest',r.connection_revision,now()+interval '10 minutes')
  ON CONFLICT(tenant_id,connection_id,actor_id) DO UPDATE SET code_digest=excluded.code_digest,connection_revision=excluded.connection_revision,expires_at=excluded.expires_at;
  RETURN jsonb_build_object('ok',true,'botId',r.bot_id);
 ELSIF op='configure' AND admin THEN
  d:=b->>'directorId';en:=(b->>'enabled')::boolean;tm:=(b->>'reportTime')::time;rem:=(b->>'reminderMinutes')::integer;esc:=(b->>'escalationMinutes')::integer;rev:=(b->>'revision')::bigint;
  IF en IS NULL OR tm IS NULL OR rem IS NULL OR esc IS NULL OR rev IS NULL OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=t AND m.auth_user_id=d AND m.status='active' AND m.role IN ('owner','admin')) THEN RAISE EXCEPTION 'Invalid config' USING ERRCODE='22023'; END IF;
  IF en AND NOT EXISTS(SELECT 1 FROM dumich_connect.notify_recipients p WHERE p.tenant_id=t AND p.connection_id=k AND p.actor_id=d AND p.opted_in) THEN RAISE EXCEPTION 'Director must opt in' USING ERRCODE='22023'; END IF;
  IF rev=0 THEN
   INSERT INTO dumich_connect.notify_config(tenant_id,connection_id,director_id,enabled,report_time,reminder_minutes,escalation_minutes) VALUES(t,k,d,en,tm,rem,esc);
  ELSE
   UPDATE dumich_connect.notify_config SET director_id=d,enabled=en,enabled_at=CASE WHEN NOT enabled AND en THEN now() ELSE enabled_at END,report_time=tm,reminder_minutes=rem,escalation_minutes=esc,revision=revision+1 WHERE tenant_id=t AND connection_id=k AND revision=rev;
   IF NOT FOUND THEN RAISE EXCEPTION 'Config changed' USING ERRCODE='40001'; END IF;
  END IF;
  RETURN jsonb_build_object('ok',true);
 ELSE RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
END $$;
ALTER FUNCTION dumich_connect.notify_admin(text,uuid,jsonb) OWNER TO dumich_notify_internal;
REVOKE ALL ON FUNCTION dumich_connect.notify_admin(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.notify_admin(text,uuid,jsonb) TO dumich_app_dev;

-- Private /start code and /stop only. Never persist raw Telegram messages.
CREATE FUNCTION dumich_connect.notify_private(k uuid,webhook_digest text,c text,code text,op text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r record; q dumich_connect.notify_codes%ROWTYPE;
BEGIN
 IF c IS NULL OR c !~ '^[1-9][0-9]{0,19}$' THEN RETURN false; END IF;
 -- For /stop allow a paused but still authenticated webhook; for enrollment require active.
 IF op='stop' THEN
  UPDATE dumich_connect.notify_recipients p SET opted_in=false,revision=p.revision+1,updated_at=now()
  FROM dumich_connect.telegram_webhooks w WHERE w.connection_id=k AND w.secret_digest=webhook_digest AND w.tenant_id=p.tenant_id AND w.connection_id=p.connection_id AND p.chat_id=c;
  DELETE FROM dumich_connect.notify_codes q USING dumich_connect.notify_recipients p,dumich_connect.telegram_webhooks w
   WHERE w.connection_id=k AND w.secret_digest=webhook_digest AND w.tenant_id=p.tenant_id AND p.connection_id=k AND p.chat_id=c AND q.tenant_id=p.tenant_id AND q.connection_id=k AND q.actor_id=p.actor_id;
  RETURN true;
 END IF;
 IF op<>'start' OR code IS NULL OR code !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
 SELECT x.* INTO r FROM dumich_connect.notify_active() x JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=x.tenant_id AND w.connection_id=x.connection_id WHERE x.connection_id=k AND w.secret_digest=webhook_digest;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO q FROM dumich_connect.notify_codes nc WHERE nc.tenant_id=r.tenant_id AND nc.connection_id=k AND nc.code_digest=code AND nc.expires_at>now() AND nc.connection_revision=r.connection_revision FOR UPDATE;
 IF NOT FOUND OR NOT dumich_connect.notify_actor_allowed(r.tenant_id,r.object_id,q.actor_id) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM dumich_connect.notify_recipients p WHERE p.tenant_id=r.tenant_id AND p.connection_id=k AND p.chat_id=c AND p.actor_id<>q.actor_id) THEN RETURN false; END IF;
 INSERT INTO dumich_connect.notify_recipients(tenant_id,connection_id,actor_id,chat_id) VALUES(r.tenant_id,k,q.actor_id,c)
 ON CONFLICT(tenant_id,connection_id,actor_id) DO UPDATE SET chat_id=excluded.chat_id,opted_in=true,revision=notify_recipients.revision+1,updated_at=now();
 DELETE FROM dumich_connect.notify_codes nc WHERE nc.tenant_id=r.tenant_id AND nc.connection_id=k AND nc.actor_id=q.actor_id;
 RETURN true;
END $$;
ALTER FUNCTION dumich_connect.notify_private(uuid,text,text,text,text) OWNER TO dumich_notify_internal;
REVOKE ALL ON FUNCTION dumich_connect.notify_private(uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.notify_private(uuid,text,text,text,text) TO dumich_app_dev;
COMMIT;
