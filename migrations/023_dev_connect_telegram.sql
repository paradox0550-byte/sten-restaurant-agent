-- Dev candidate. Bind inbound Telegram to the original connection and exact chat.
BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE TABLE dumich_connect.telegram_webhooks(
 tenant_id text NOT NULL,connection_id uuid NOT NULL UNIQUE,bot_id text NOT NULL UNIQUE CHECK(bot_id ~ '^[0-9]{1,20}$'),
 revision bigint NOT NULL,secret_digest text NOT NULL CHECK(secret_digest ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN ('pending','active','error')),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,connection_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id));
ALTER TABLE dumich_connect.telegram_webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.telegram_webhooks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.telegram_webhooks FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,UPDATE ON dumich_connect.telegram_webhooks TO dumich_connect_runtime;
CREATE POLICY tg_bind_runtime ON dumich_connect.telegram_webhooks TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
GRANT USAGE ON SCHEMA dumich_telegram,dumich_tasks TO dumich_connect_runtime;
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_connect_runtime;
GRANT SELECT(tenant_id,chat_id,department,board_id) ON dumich_telegram.routes TO dumich_connect_runtime;
GRANT SELECT(tenant_id,chat_id,message_id,department,review_status) ON dumich_telegram.inbox TO dumich_connect_runtime;
GRANT SELECT(tenant_id,board_id,object_id) ON dumich_tasks.boards TO dumich_connect_runtime;
CREATE POLICY connect_tg_chats ON dumich_telegram.chats FOR SELECT TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY connect_tg_routes ON dumich_telegram.routes FOR SELECT TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY connect_tg_inbox ON dumich_telegram.inbox FOR SELECT TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY connect_tg_boards ON dumich_tasks.boards FOR SELECT TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true));
ALTER TABLE dumich_connect.events DROP CONSTRAINT events_action_check;
ALTER TABLE dumich_connect.events ADD CONSTRAINT events_action_check CHECK(action IN ('save','pause','resume','disconnect','check','schedule','sync','telegram_webhook'));
CREATE UNIQUE INDEX connect_telegram_chat_unique ON dumich_connect.connections(tenant_id,external_id) WHERE provider='telegram' AND state<>'disabled';
CREATE FUNCTION dumich_connect.bind_telegram(k uuid,rev bigint,bot text,digest text,phase text,err text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); r dumich_connect.connections%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM dumich_connect.connections WHERE tenant_id=t AND connection_id=k AND provider='telegram' AND enabled AND state='verified' AND revision=rev FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=r.object_id AND active)
 OR NOT EXISTS(SELECT 1 FROM dumich_telegram.chats WHERE tenant_id=t AND chat_id=r.external_id AND enabled AND notice_confirmed)
 THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='42501'; END IF;
 IF phase='reserve' THEN
  INSERT INTO dumich_connect.telegram_webhooks(tenant_id,connection_id,bot_id,revision,secret_digest,state)
  VALUES(t,k,bot,rev,digest,'pending')
  ON CONFLICT(tenant_id,connection_id) DO UPDATE SET bot_id=excluded.bot_id,revision=excluded.revision,secret_digest=excluded.secret_digest,state='pending',updated_at=now()
  WHERE telegram_webhooks.state<>'pending' OR telegram_webhooks.updated_at<now()-interval '5 minutes';
  IF NOT FOUND THEN RAISE EXCEPTION 'Activation pending' USING ERRCODE='40001'; END IF;
 ELSIF phase IN ('active','error') THEN
  UPDATE dumich_connect.telegram_webhooks SET state=phase,updated_at=now() WHERE tenant_id=t AND connection_id=k AND bot_id=bot AND revision=rev AND secret_digest=digest AND state='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Activation changed' USING ERRCODE='40001'; END IF;
  INSERT INTO dumich_connect.events(tenant_id,connection_id,event_id,actor_id,action,outcome,error_code)
  VALUES(t,k,gen_random_uuid(),a,'telegram_webhook',CASE WHEN phase='active' THEN 'success' ELSE 'error' END,CASE WHEN phase='error' THEN err ELSE NULL END);
 ELSE RAISE EXCEPTION 'Invalid phase' USING ERRCODE='22023'; END IF;
END $$;
ALTER FUNCTION dumich_connect.bind_telegram(uuid,bigint,text,text,text,text) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.bind_telegram(uuid,bigint,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.bind_telegram(uuid,bigint,text,text,text,text) TO dumich_app_dev;

-- Check the exact restaurant before using the existing approval-gated agent.
CREATE FUNCTION dumich_connect.guard_telegram_admin(c text,b uuid,m text,require_binding boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); r dumich_connect.connections%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM dumich_connect.connections WHERE tenant_id=t AND provider='telegram' AND external_id=c AND enabled AND state='verified' FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=r.object_id AND active) THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='42501'; END IF;
 IF require_binding AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_webhooks WHERE tenant_id=t AND connection_id=r.connection_id AND revision=r.revision AND state='active') THEN RAISE EXCEPTION 'Webhook unavailable' USING ERRCODE='42501'; END IF;
 IF m IS NOT NULL THEN
  SELECT rt.board_id INTO b FROM dumich_telegram.inbox i JOIN dumich_telegram.routes rt ON rt.tenant_id=i.tenant_id AND rt.chat_id=i.chat_id AND rt.department=i.department WHERE i.tenant_id=t AND i.chat_id=c AND i.message_id=m AND i.review_status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Route unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 IF b IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dumich_tasks.boards WHERE tenant_id=t AND board_id=b AND object_id=r.object_id) THEN RAISE EXCEPTION 'Restaurant mismatch' USING ERRCODE='42501'; END IF;
END $$;
ALTER FUNCTION dumich_connect.guard_telegram_admin(text,uuid,text,boolean) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.guard_telegram_admin(text,uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.guard_telegram_admin(text,uuid,text,boolean) TO dumich_app_dev;

-- Dedicated non-login reader/ingestor. Never reads the credential vault.
CREATE ROLE dumich_connect_webhook NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_connect,dumich_org,dumich_telegram TO dumich_connect_webhook;
GRANT SELECT(tenant_id,connection_id,bot_id,revision,secret_digest,state) ON dumich_connect.telegram_webhooks TO dumich_connect_webhook;
GRANT SELECT(tenant_id,connection_id,object_id,provider,external_id,enabled,state,revision) ON dumich_connect.connections TO dumich_connect_webhook;
GRANT SELECT(tenant_id,object_id,active) ON dumich_org.objects TO dumich_connect_webhook;
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_connect_webhook;
GRANT INSERT ON dumich_telegram.inbox TO dumich_connect_webhook;
CREATE POLICY webhook_bind_read ON dumich_connect.telegram_webhooks FOR SELECT TO dumich_connect_webhook USING(true);
CREATE POLICY webhook_connection_read ON dumich_connect.connections FOR SELECT TO dumich_connect_webhook USING(true);
CREATE POLICY webhook_object_read ON dumich_org.objects FOR SELECT TO dumich_connect_webhook USING(true);
CREATE POLICY webhook_chat_read ON dumich_telegram.chats FOR SELECT TO dumich_connect_webhook USING(true);
CREATE POLICY webhook_inbox_insert ON dumich_telegram.inbox FOR INSERT TO dumich_connect_webhook WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_connect.accept_telegram(k uuid,digest text,c text,m text,u text,d text,p text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text;
BEGIN
 SELECT w.tenant_id INTO t FROM dumich_connect.telegram_webhooks w
 JOIN dumich_connect.connections x ON x.tenant_id=w.tenant_id AND x.connection_id=w.connection_id
 JOIN dumich_org.objects o ON o.tenant_id=x.tenant_id AND o.object_id=x.object_id
 JOIN dumich_telegram.chats ch ON ch.tenant_id=x.tenant_id AND ch.chat_id=x.external_id
 WHERE w.connection_id=k AND w.secret_digest=digest AND w.state='active' AND w.revision=x.revision
 AND x.provider='telegram' AND x.enabled AND x.state='verified' AND x.external_id=c AND o.active AND ch.enabled AND ch.notice_confirmed;
 IF t IS NULL THEN RETURN false; END IF;
 IF d NOT IN ('safety','engineering','kitchen','service','warehouse','people','bar') OR p NOT IN ('urgent','normal') OR m !~ '^[0-9]{1,20}$' OR u !~ '^[0-9]{1,20}$' THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 PERFORM set_config('app.tenant_id',t,true);
 INSERT INTO dumich_telegram.inbox(tenant_id,chat_id,message_id,update_id,department,priority) VALUES(t,c,m,u,d,p) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
ALTER FUNCTION dumich_connect.accept_telegram(uuid,text,text,text,text,text,text) OWNER TO dumich_connect_webhook;
REVOKE ALL ON FUNCTION dumich_connect.accept_telegram(uuid,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.accept_telegram(uuid,text,text,text,text,text,text) TO dumich_app_dev;
COMMIT;
