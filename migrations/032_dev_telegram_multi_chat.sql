-- Dev only: additional authorized chats for an existing restaurant connection.
BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE TABLE dumich_connect.telegram_chat_bindings(
 tenant_id text NOT NULL, connection_id uuid NOT NULL, chat_id text NOT NULL UNIQUE CHECK(chat_id ~ '^-[0-9]{1,20}$'),
 object_id uuid NOT NULL, revision bigint NOT NULL, enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,connection_id,chat_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id),
 FOREIGN KEY(tenant_id,chat_id) REFERENCES dumich_telegram.chats(tenant_id,chat_id)
);
ALTER TABLE dumich_connect.telegram_chat_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.telegram_chat_bindings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.telegram_chat_bindings FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,UPDATE ON dumich_connect.telegram_chat_bindings TO dumich_connect_runtime;
GRANT SELECT ON dumich_connect.telegram_chat_bindings TO dumich_connect_webhook;
CREATE POLICY tg_extra_runtime ON dumich_connect.telegram_chat_bindings TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY tg_extra_webhook ON dumich_connect.telegram_chat_bindings FOR SELECT TO dumich_connect_webhook USING(true);
CREATE OR REPLACE FUNCTION dumich_connect.accept_telegram(k uuid,digest text,c text,m text,u text,d text,p text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text;
BEGIN
 SELECT w.tenant_id INTO t FROM dumich_connect.telegram_webhooks w
 JOIN dumich_connect.connections x ON x.tenant_id=w.tenant_id AND x.connection_id=w.connection_id
 JOIN dumich_org.objects o ON o.tenant_id=x.tenant_id AND o.object_id=x.object_id
 JOIN dumich_telegram.chats ch ON ch.tenant_id=x.tenant_id AND ch.chat_id=c
 WHERE w.connection_id=k AND w.secret_digest=digest AND w.state='active' AND w.revision=x.revision
 AND x.provider='telegram' AND x.enabled AND x.state='verified' AND o.active AND ch.enabled AND ch.notice_confirmed
 AND ((x.external_id=c AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings blocked WHERE blocked.tenant_id=x.tenant_id AND blocked.chat_id=c)) OR EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings b WHERE b.tenant_id=x.tenant_id AND b.connection_id=k AND b.chat_id=c AND b.revision=x.revision AND b.enabled AND EXISTS(SELECT 1 FROM dumich_org.objects target WHERE target.tenant_id=b.tenant_id AND target.object_id=b.object_id AND target.active)));
 IF t IS NULL THEN RETURN false; END IF;
 IF d NOT IN ('safety','engineering','kitchen','service','warehouse','people','bar') OR p NOT IN ('urgent','normal') OR m !~ '^[0-9]{1,20}$' OR u !~ '^[0-9]{1,20}$' THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 PERFORM set_config('app.tenant_id',t,true);
 INSERT INTO dumich_telegram.inbox(tenant_id,chat_id,message_id,update_id,department,priority) VALUES(t,c,m,u,d,p) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
CREATE FUNCTION dumich_connect.set_telegram_chat(k uuid,rev bigint,c text,en boolean,target_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_connect.connections x JOIN dumich_org.objects o ON o.tenant_id=x.tenant_id AND o.object_id=x.object_id WHERE x.tenant_id=t AND x.connection_id=k AND x.revision=rev AND x.provider='telegram' AND x.enabled AND x.state='verified' AND o.active) THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='42501'; END IF;
 IF en AND NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=target_id AND active) THEN RAISE EXCEPTION 'Restaurant unavailable' USING ERRCODE='42501'; END IF;
 IF en AND NOT EXISTS(SELECT 1 FROM dumich_telegram.chats WHERE tenant_id=t AND chat_id=c AND enabled AND notice_confirmed) THEN RAISE EXCEPTION 'Chat unavailable' USING ERRCODE='42501'; END IF;
 IF en THEN
 INSERT INTO dumich_connect.telegram_chat_bindings(tenant_id,connection_id,chat_id,object_id,revision,enabled) SELECT t,k,c,target_id,rev,true FROM dumich_connect.connections x WHERE x.tenant_id=t AND x.connection_id=k
 ON CONFLICT(tenant_id,connection_id,chat_id) DO UPDATE SET revision=excluded.revision,enabled=true WHERE telegram_chat_bindings.object_id=excluded.object_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Chat already bound to another restaurant' USING ERRCODE='23505'; END IF;
 ELSE UPDATE dumich_connect.telegram_chat_bindings SET enabled=false WHERE tenant_id=t AND connection_id=k AND chat_id=c;
 END IF;
END $$;
ALTER FUNCTION dumich_connect.set_telegram_chat(uuid,bigint,text,boolean,uuid) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.set_telegram_chat(uuid,bigint,text,boolean,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.set_telegram_chat(uuid,bigint,text,boolean,uuid) TO dumich_app_dev;
CREATE OR REPLACE FUNCTION dumich_connect.guard_telegram_admin(c text,b uuid,m text,require_binding boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); r dumich_connect.connections%ROWTYPE; target uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM dumich_connect.connections WHERE tenant_id=t AND provider='telegram' AND enabled AND state='verified' AND ((external_id=c AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings blocked WHERE blocked.tenant_id=t AND blocked.chat_id=c)) OR EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=t AND cb.connection_id=connections.connection_id AND cb.chat_id=c AND cb.enabled AND cb.revision=connections.revision)) FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=r.object_id AND active) THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='42501'; END IF;
 SELECT object_id INTO target FROM dumich_connect.telegram_chat_bindings WHERE tenant_id=t AND connection_id=r.connection_id AND chat_id=c AND enabled AND revision=r.revision;
 IF target IS NULL THEN target:=r.object_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=target AND active) THEN RAISE EXCEPTION 'Restaurant unavailable' USING ERRCODE='42501'; END IF;
 IF require_binding AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_webhooks WHERE tenant_id=t AND connection_id=r.connection_id AND revision=r.revision AND state='active') THEN RAISE EXCEPTION 'Webhook unavailable' USING ERRCODE='42501'; END IF;
 IF m IS NOT NULL THEN
  SELECT rt.board_id INTO b FROM dumich_telegram.inbox i JOIN dumich_telegram.routes rt ON rt.tenant_id=i.tenant_id AND rt.chat_id=i.chat_id AND rt.department=i.department WHERE i.tenant_id=t AND i.chat_id=c AND i.message_id=m AND i.review_status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Route unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 IF b IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dumich_tasks.boards WHERE tenant_id=t AND board_id=b AND object_id=target) THEN RAISE EXCEPTION 'Restaurant mismatch' USING ERRCODE='42501'; END IF;
END $$;
ALTER FUNCTION dumich_connect.guard_telegram_admin(text,uuid,text,boolean) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.guard_telegram_admin(text,uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.guard_telegram_admin(text,uuid,text,boolean) TO dumich_app_dev;



-- Durable group dispatch queue; no credentials or message body stored here.
CREATE TABLE dumich_connect.telegram_task_dispatch(
 tenant_id text NOT NULL, board_id uuid NOT NULL, task_id uuid NOT NULL, chat_id text NOT NULL,
 approved_by text NOT NULL, connection_id uuid NOT NULL, connection_revision bigint NOT NULL, object_id uuid NOT NULL,
 task_revision bigint NOT NULL, assignee_id text NOT NULL, claim_id uuid, run_id uuid,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','uncertain','cancelled','failed')),
 telegram_message_id text CHECK(telegram_message_id ~ '^[0-9]{1,20}$'),
 created_at timestamptz NOT NULL DEFAULT now(), claimed_at timestamptz, sent_at timestamptz,
 PRIMARY KEY(tenant_id,board_id,task_id),
 FOREIGN KEY(tenant_id,chat_id) REFERENCES dumich_telegram.chats(tenant_id,chat_id),
 FOREIGN KEY(tenant_id,board_id,task_id) REFERENCES dumich_tasks.tasks(tenant_id,board_id,task_id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id)
);
ALTER TABLE dumich_connect.telegram_task_dispatch ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.telegram_task_dispatch FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.telegram_task_dispatch FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,UPDATE ON dumich_connect.telegram_task_dispatch TO dumich_connect_runtime;
CREATE POLICY tg_dispatch_runtime ON dumich_connect.telegram_task_dispatch TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_connect.approve_and_enqueue(c text,m text,k uuid,n text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM dumich_connect.guard_telegram_admin(c,NULL,m,true);
 PERFORM dumich_telegram.approve_message(c,m,k,n);
 PERFORM dumich_connect.enqueue_approved_task(c,m,k);
END $fn$;
CREATE FUNCTION dumich_connect.enqueue_approved_task(c text,m text,k uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 INSERT INTO dumich_connect.telegram_task_dispatch(tenant_id,board_id,task_id,chat_id,approved_by,connection_id,connection_revision,object_id,task_revision,assignee_id)
 SELECT t,l.board_id,k,c,a,x.connection_id,x.revision,b.object_id,task.revision,task.assignee_id
 FROM dumich_telegram.task_links l
 JOIN dumich_telegram.inbox i ON i.tenant_id=l.tenant_id AND i.chat_id=l.chat_id AND i.message_id=l.message_id
 JOIN dumich_tasks.tasks task ON task.tenant_id=l.tenant_id AND task.board_id=l.board_id AND task.task_id=l.task_id
 JOIN dumich_tasks.boards b ON b.tenant_id=l.tenant_id AND b.board_id=l.board_id
 JOIN dumich_connect.connections x ON x.tenant_id=t AND x.provider='telegram' AND x.enabled AND x.state='verified'
 JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=t AND w.connection_id=x.connection_id AND w.revision=x.revision AND w.state='active'
 WHERE l.tenant_id=t AND l.chat_id=c AND l.message_id=m AND l.task_id=k AND i.review_status='accepted'
 AND (EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=t AND cb.connection_id=x.connection_id AND cb.chat_id=c AND cb.object_id=b.object_id AND cb.enabled AND cb.revision=x.revision)
 OR (x.external_id=c AND x.object_id=b.object_id AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=t AND cb.chat_id=c)));
 IF NOT FOUND THEN RAISE EXCEPTION 'Approved task unavailable' USING ERRCODE='42501'; END IF;
END $fn$;
ALTER FUNCTION dumich_connect.enqueue_approved_task(text,text,uuid) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.enqueue_approved_task(text,text,uuid),dumich_connect.approve_and_enqueue(text,text,uuid,text) FROM PUBLIC;
ALTER FUNCTION dumich_connect.approve_and_enqueue(text,text,uuid,text) OWNER TO dumich_connect_runtime;
GRANT EXECUTE ON FUNCTION dumich_telegram.approve_message(text,text,uuid,text) TO dumich_connect_runtime;
GRANT EXECUTE ON FUNCTION dumich_connect.approve_and_enqueue(text,text,uuid,text) TO dumich_app_dev;


-- Narrow runtime reads for atomic enqueue; the application role has no direct queue access.
GRANT SELECT(tenant_id,board_id,task_id,chat_id,message_id) ON dumich_telegram.task_links TO dumich_connect_runtime;
GRANT SELECT(tenant_id,board_id,task_id,revision,assignee_id) ON dumich_tasks.tasks TO dumich_connect_runtime;
CREATE POLICY tg_dispatch_runtime_links ON dumich_telegram.task_links FOR SELECT TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY tg_dispatch_runtime_tasks ON dumich_tasks.tasks FOR SELECT TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true));
-- Existing autonomous engine identity claims and completes queue records. No credential grants.
GRANT USAGE ON SCHEMA dumich_tasks,dumich_telegram TO dumich_engine_internal;
GRANT SELECT,UPDATE ON dumich_connect.telegram_task_dispatch TO dumich_engine_internal;
CREATE POLICY tg_dispatch_engine ON dumich_connect.telegram_task_dispatch TO dumich_engine_internal USING(true) WITH CHECK(true);
GRANT SELECT ON dumich_connect.telegram_chat_bindings TO dumich_engine_internal;
CREATE POLICY tg_bindings_engine ON dumich_connect.telegram_chat_bindings FOR SELECT TO dumich_engine_internal USING(true);
GRANT SELECT(external_id) ON dumich_connect.connections TO dumich_engine_internal;
GRANT SELECT(name) ON dumich_org.objects TO dumich_engine_internal;
GRANT SELECT(tenant_id,connection_id,revision,state,bot_id) ON dumich_connect.telegram_webhooks TO dumich_engine_internal;
CREATE POLICY tg_dispatch_webhook_engine ON dumich_connect.telegram_webhooks FOR SELECT TO dumich_engine_internal USING(true);
GRANT SELECT(tenant_id,connection_id,actor_id,chat_id,bot_id,opted_in,revision) ON dumich_connect.notify_recipients TO dumich_engine_internal;
CREATE POLICY tg_dispatch_recipient_engine ON dumich_connect.notify_recipients FOR SELECT TO dumich_engine_internal USING(true);
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_engine_internal;
CREATE POLICY tg_dispatch_chat_engine ON dumich_telegram.chats FOR SELECT TO dumich_engine_internal USING(true);
GRANT SELECT(tenant_id,board_id,object_id) ON dumich_tasks.boards TO dumich_engine_internal;
CREATE POLICY tg_dispatch_board_engine ON dumich_tasks.boards FOR SELECT TO dumich_engine_internal USING(true);
GRANT SELECT(tenant_id,board_id,task_id,title,status,assignee_id,due_at,revision) ON dumich_tasks.tasks TO dumich_engine_internal;
CREATE POLICY tg_dispatch_task_engine ON dumich_tasks.tasks FOR SELECT TO dumich_engine_internal USING(true);
CREATE INDEX tg_dispatch_pending ON dumich_connect.telegram_task_dispatch(state,created_at);
-- Internal payload resolves only approved, unchanged tasks and current, opted-in recipients.
CREATE FUNCTION dumich_connect.dispatch_data(t text,b uuid,k uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('tenantId',q.tenant_id,'actorId',q.approved_by,'connectionId',q.connection_id,
 'connectionRevision',q.connection_revision::text,'objectId',q.object_id,'registryObjectId',x.object_id,
 'boardId',q.board_id,'taskId',q.task_id,'chatId',q.chat_id,'botId',w.bot_id,'recipientId',r.chat_id,
 'recipientRevision',r.revision::text,'taskRevision',task.revision::text,
 'title',task.title,'objectName',o.name,'deadline',task.due_at)
 FROM dumich_connect.telegram_task_dispatch q
 JOIN dumich_tasks.tasks task ON task.tenant_id=q.tenant_id AND task.board_id=q.board_id AND task.task_id=q.task_id
 JOIN dumich_tasks.boards b0 ON b0.tenant_id=q.tenant_id AND b0.board_id=q.board_id AND b0.object_id=q.object_id
 JOIN dumich_org.objects o ON o.tenant_id=q.tenant_id AND o.object_id=q.object_id AND o.active
 JOIN dumich_connect.connections x ON x.tenant_id=q.tenant_id AND x.connection_id=q.connection_id AND x.revision=q.connection_revision AND x.provider='telegram' AND x.enabled AND x.state='verified'
 JOIN dumich_org.objects anchor ON anchor.tenant_id=x.tenant_id AND anchor.object_id=x.object_id AND anchor.active
 JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=x.tenant_id AND w.connection_id=x.connection_id AND w.revision=x.revision AND w.state='active'
 JOIN dumich_telegram.chats ch ON ch.tenant_id=q.tenant_id AND ch.chat_id=q.chat_id AND ch.enabled AND ch.notice_confirmed
 JOIN public.dumrauf_auth_memberships a ON a.tenant_id=q.tenant_id AND a.auth_user_id=q.approved_by AND a.status='active' AND a.role IN ('owner','admin')
 JOIN public.dumrauf_auth_memberships m ON m.tenant_id=q.tenant_id AND m.auth_user_id=q.assignee_id AND m.status='active'
 LEFT JOIN dumich_connect.notify_recipients r ON r.tenant_id=q.tenant_id AND r.connection_id=q.connection_id AND r.actor_id=q.assignee_id AND r.bot_id=w.bot_id AND r.opted_in
 WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k AND q.state IN ('pending','sending')
 AND task.revision=q.task_revision AND task.assignee_id=q.assignee_id AND task.status='new' AND task.due_at IS NOT NULL
 AND (EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=q.tenant_id AND cb.connection_id=q.connection_id AND cb.chat_id=q.chat_id AND cb.object_id=q.object_id AND cb.enabled AND cb.revision=x.revision)
 OR (x.external_id=q.chat_id AND x.object_id=q.object_id AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=q.tenant_id AND cb.chat_id=q.chat_id)))
$fn$;
ALTER FUNCTION dumich_connect.dispatch_data(text,uuid,uuid) OWNER TO dumich_engine_internal;
REVOKE ALL ON FUNCTION dumich_connect.dispatch_data(text,uuid,uuid) FROM PUBLIC;
CREATE FUNCTION dumich_connect.dispatch_claim(run uuid,claim uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE q dumich_connect.telegram_task_dispatch%ROWTYPE;
BEGIN
 IF run IS NULL OR claim IS NULL OR NOT EXISTS(SELECT 1 FROM dumich_connect.engine_control WHERE singleton AND run_id=run AND lease_until>now() FOR UPDATE) THEN RETURN NULL;END IF;
 -- Never retry a lost send; Telegram may already have accepted the message.
 UPDATE dumich_connect.telegram_task_dispatch SET state='uncertain' WHERE state='sending' AND claimed_at<now()-interval '2 minutes';
 UPDATE dumich_connect.telegram_task_dispatch d SET state='cancelled' WHERE d.state='pending' AND dumich_connect.dispatch_data(d.tenant_id,d.board_id,d.task_id) IS NULL;
 SELECT d.* INTO q FROM dumich_connect.telegram_task_dispatch d
 WHERE d.state='pending' AND (dumich_connect.dispatch_data(d.tenant_id,d.board_id,d.task_id)->>'recipientId') IS NOT NULL
 ORDER BY d.created_at,d.tenant_id,d.task_id LIMIT 1 FOR UPDATE OF d SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL;END IF;
 UPDATE dumich_connect.telegram_task_dispatch SET state='sending',claim_id=claim,run_id=run,claimed_at=now()
 WHERE tenant_id=q.tenant_id AND board_id=q.board_id AND task_id=q.task_id;
 RETURN jsonb_build_object('tenantId',q.tenant_id,'boardId',q.board_id,'taskId',q.task_id,'claimId',claim);
END $fn$;
CREATE FUNCTION dumich_connect.dispatch_payload(run uuid,t text,b uuid,k uuid,claim uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT dumich_connect.dispatch_data(t,b,k) FROM dumich_connect.telegram_task_dispatch q
 WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k AND q.claim_id=claim AND q.run_id=run AND q.state='sending'
 AND q.claimed_at>now()-interval '2 minutes'
 AND EXISTS(SELECT 1 FROM dumich_connect.engine_control WHERE singleton AND run_id=run AND lease_until>now())
$fn$;
CREATE FUNCTION dumich_connect.dispatch_finish(run uuid,t text,b uuid,k uuid,claim uuid,s text,msg text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF s IS NULL OR s NOT IN ('sent','uncertain','cancelled','failed') OR (s='sent' AND (msg IS NULL OR msg !~ '^[1-9][0-9]{0,19}$')) OR (s<>'sent' AND msg IS NOT NULL) THEN RAISE EXCEPTION 'Invalid dispatch result' USING ERRCODE='22023';END IF;
 UPDATE dumich_connect.telegram_task_dispatch SET state=s,telegram_message_id=msg,sent_at=CASE WHEN s='sent' THEN now() ELSE NULL END
 WHERE tenant_id=t AND board_id=b AND task_id=k AND claim_id=claim AND run_id=run AND (state='sending' OR (state='uncertain' AND s='sent'));
 RETURN FOUND;
END $fn$;
ALTER FUNCTION dumich_connect.dispatch_claim(uuid,uuid) OWNER TO dumich_engine_internal;
ALTER FUNCTION dumich_connect.dispatch_payload(uuid,text,uuid,uuid,uuid) OWNER TO dumich_engine_internal;
ALTER FUNCTION dumich_connect.dispatch_finish(uuid,text,uuid,uuid,uuid,text,text) OWNER TO dumich_engine_internal;
REVOKE ALL ON FUNCTION dumich_connect.dispatch_claim(uuid,uuid),dumich_connect.dispatch_payload(uuid,text,uuid,uuid,uuid),dumich_connect.dispatch_finish(uuid,text,uuid,uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.dispatch_claim(uuid,uuid),dumich_connect.dispatch_payload(uuid,text,uuid,uuid,uuid),dumich_connect.dispatch_finish(uuid,text,uuid,uuid,uuid,text,text) TO dumich_engine_worker;

COMMIT;
