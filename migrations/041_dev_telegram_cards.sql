-- Opt-in only. Older messages have no card_kind and are never edited.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE ROLE dumich_card_acl NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_card_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_org,dumich_tasks,dumich_connect,dumich_telegram TO dumich_card_acl;
GRANT CREATE ON SCHEMA dumich_connect TO dumich_card_acl;
ALTER TABLE dumich_connect.telegram_task_dispatch ADD COLUMN card_kind text CHECK(card_kind IN ('text','photo')),
 ADD COLUMN shown_revision bigint, ADD COLUMN shown_late boolean, ADD COLUMN edit_after timestamptz;
CREATE TABLE dumich_connect.card_updates(
 connection_id uuid NOT NULL, update_id text NOT NULL CHECK(update_id ~ '^[0-9]{1,20}$'),
 callback_digest text NOT NULL CHECK(callback_digest ~ '^[a-f0-9]{64}$'), received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(connection_id,update_id), UNIQUE(connection_id,callback_digest)
);
ALTER TABLE dumich_connect.card_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.card_updates FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.card_updates FROM PUBLIC,dumich_app_dev,dumich_engine_worker;
GRANT INSERT ON dumich_connect.card_updates TO dumich_card_acl;
CREATE POLICY card_record ON dumich_connect.card_updates FOR INSERT TO dumich_card_acl WITH CHECK(true);
GRANT SELECT(tenant_id,auth_user_id,role,status) ON public.dumrauf_auth_memberships TO dumich_card_acl;
GRANT SELECT(tenant_id,actor_id,board_id,role) ON dumich_tasks.members TO dumich_card_acl;
GRANT SELECT(tenant_id,board_id,object_id) ON dumich_tasks.boards TO dumich_card_acl;
GRANT SELECT(tenant_id,board_id,task_id,assignee_id,status,revision,title,audit_data,due_at) ON dumich_tasks.tasks TO dumich_card_acl;
GRANT SELECT(tenant_id,object_id,name,active) ON dumich_org.objects TO dumich_card_acl;
GRANT SELECT(tenant_id,actor_id,opted_in,bot_id,chat_id,connection_id) ON dumich_connect.notify_recipients TO dumich_card_acl;
GRANT SELECT(tenant_id,connection_id,state,revision,bot_id,secret_digest) ON dumich_connect.telegram_webhooks TO dumich_card_acl;
GRANT SELECT(tenant_id,connection_id,provider,state,revision,enabled,external_id,object_id) ON dumich_connect.connections TO dumich_card_acl;
GRANT SELECT(tenant_id,connection_id,object_id,chat_id,revision,enabled) ON dumich_connect.telegram_chat_bindings TO dumich_card_acl;
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_card_acl;
GRANT SELECT(singleton,run_id,lease_until) ON dumich_connect.engine_control TO dumich_card_acl;
GRANT SELECT,UPDATE(card_kind,shown_revision,shown_late,edit_after) ON dumich_connect.telegram_task_dispatch TO dumich_card_acl;
DO $$
DECLARE tab regclass;
BEGIN
 FOREACH tab IN ARRAY ARRAY['public.dumrauf_auth_memberships','dumich_tasks.members','dumich_tasks.boards','dumich_tasks.tasks','dumich_org.objects','dumich_connect.notify_recipients','dumich_connect.telegram_webhooks','dumich_connect.connections','dumich_connect.telegram_chat_bindings','dumich_telegram.chats','dumich_connect.engine_control','dumich_connect.telegram_task_dispatch']::regclass[] LOOP
  EXECUTE format('CREATE POLICY card_read ON %s FOR SELECT TO dumich_card_acl USING (true)',tab);
 END LOOP;
END $$;
CREATE POLICY card_visible ON dumich_connect.telegram_task_dispatch FOR UPDATE TO dumich_card_acl USING(state='sent') WITH CHECK(state='sent');
-- Internal capability shared by authenticated callbacks and the leased editor.
CREATE FUNCTION dumich_connect.card_context(t text,b uuid,k uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('tenantId',t,'actorId',q.approved_by,'assignee',q.assignee_id,'boardId',b,'taskId',k,
 'connectionId',c.connection_id,'connectionRevision',c.revision::text,'registryObjectId',c.object_id,'chatId',q.chat_id,
 'botId',w.bot_id,'recipientId',r.chat_id,'kind',q.card_kind,'messageId',q.telegram_message_id,
 'title',d.title,'deadline',d.due_at,'objectName',o.name,'status',d.status,'revision',d.revision,
 'criteria',left(d.audit_data->>'criterion',500),'priority',d.audit_data->>'priority')
 FROM dumich_connect.telegram_task_dispatch q JOIN dumich_tasks.tasks d USING(tenant_id,board_id,task_id)
 JOIN dumich_tasks.boards board ON board.tenant_id=t AND board.board_id=b AND board.object_id=q.object_id
 JOIN dumich_org.objects o ON o.tenant_id=t AND o.object_id=q.object_id AND o.active
 JOIN dumich_connect.connections c ON c.tenant_id=t AND c.connection_id=q.connection_id AND c.revision=q.connection_revision AND c.enabled AND c.state='verified' AND c.provider='telegram'
 JOIN dumich_org.objects anchor ON anchor.tenant_id=t AND anchor.object_id=c.object_id AND anchor.active
 JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=t AND w.connection_id=c.connection_id AND w.revision=c.revision AND w.state='active'
 JOIN dumich_telegram.chats ch ON ch.tenant_id=t AND ch.chat_id=q.chat_id AND ch.enabled AND ch.notice_confirmed
 JOIN dumich_connect.notify_recipients r ON r.tenant_id=t AND r.actor_id=q.assignee_id AND r.connection_id=c.connection_id AND r.opted_in AND r.bot_id=w.bot_id
 JOIN public.dumrauf_auth_memberships u ON u.tenant_id=t AND u.auth_user_id=q.assignee_id AND u.status='active' AND u.role IN ('owner','admin','manager')
 JOIN public.dumrauf_auth_memberships a ON a.tenant_id=t AND a.auth_user_id=q.approved_by AND a.status='active' AND a.role IN ('owner','admin')
 JOIN dumich_tasks.members m ON m.tenant_id=t AND m.board_id=b AND m.actor_id=q.assignee_id AND m.role IN ('owner','editor')
 JOIN dumich_tasks.members owner ON owner.tenant_id=t AND owner.board_id=b AND owner.actor_id=q.approved_by AND owner.role IN ('owner','editor')
 WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k AND q.state IN ('sending','sent')
 AND d.assignee_id=q.assignee_id AND d.due_at IS NOT NULL AND d.audit_data->>'sourceRef' LIKE 'decision.%'
 AND (EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=t AND cb.connection_id=c.connection_id AND cb.chat_id=q.chat_id AND cb.object_id=q.object_id AND cb.enabled AND cb.revision=c.revision)
 OR (c.external_id=q.chat_id AND c.object_id=q.object_id AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=t AND cb.chat_id=q.chat_id)))
$$;
CREATE FUNCTION dumich_connect.card_transition(c uuid,secret text,ch text,msg text,bot text,sender text,k uuid,rev bigint,op text,upd text,cb text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb; t text; b uuid;
BEGIN
 SELECT q.tenant_id,q.board_id INTO t,b FROM dumich_connect.telegram_task_dispatch q
 JOIN dumich_connect.telegram_webhooks w USING(tenant_id,connection_id)
 WHERE q.connection_id=c AND w.secret_digest=secret AND w.bot_id=bot AND w.state='active' AND q.connection_revision=w.revision
 AND q.chat_id=ch AND q.telegram_message_id=msg AND q.task_id=k AND q.state='sent' AND q.card_kind IS NOT NULL FOR UPDATE OF q;
 IF NOT FOUND THEN RETURN NULL; END IF;
 v:=dumich_connect.card_context(t,b,k);
 IF v IS NULL OR v->>'recipientId' IS DISTINCT FROM sender THEN RETURN NULL; END IF;
 INSERT INTO dumich_connect.card_updates VALUES(c,upd,cb,now()) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('outcome','duplicate'); END IF;
 IF (v->>'revision')::bigint IS DISTINCT FROM rev OR NOT coalesce((op='start' AND v->>'status'='new') OR (op='review' AND v->>'status'='in_progress'),false) THEN RETURN jsonb_build_object('outcome','stale'); END IF;
 RETURN jsonb_build_object('outcome','authorized','tenant',t,'board',b,'actor',v->>'assignee');
END $$;
CREATE FUNCTION dumich_connect.card_work(run uuid,op text,t text DEFAULT NULL,b uuid DEFAULT NULL,k uuid DEFAULT NULL,claim uuid DEFAULT NULL,kind text DEFAULT NULL,rev bigint DEFAULT NULL,late boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dumich_connect.engine_control WHERE singleton AND run_id=run AND lease_until>now()) THEN RETURN NULL; END IF;
 IF op='edit' THEN
  SELECT dumich_connect.card_context(q.tenant_id,q.board_id,q.task_id) INTO v
  FROM dumich_connect.telegram_task_dispatch q JOIN dumich_tasks.tasks d USING(tenant_id,board_id,task_id)
  WHERE q.state='sent' AND q.card_kind IS NOT NULL AND coalesce(q.edit_after,q.sent_at)<=now()
   AND (q.shown_revision<>d.revision OR q.shown_late IS DISTINCT FROM (d.status<>'done' AND d.due_at<now()))
   AND dumich_connect.card_context(q.tenant_id,q.board_id,q.task_id) IS NOT NULL
  ORDER BY coalesce(q.edit_after,q.sent_at),q.task_id LIMIT 1;
  RETURN v;
 ELSIF op='details' THEN
  IF NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_task_dispatch q WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k AND q.state='sending' AND q.claim_id=claim AND q.run_id=run) THEN RETURN NULL; END IF;
  RETURN dumich_connect.card_context(t,b,k);
 ELSIF op='confirm' AND kind IN ('text','photo') AND late IS NOT NULL AND rev IS NOT NULL THEN
  UPDATE dumich_connect.telegram_task_dispatch q SET card_kind=kind,shown_revision=rev,shown_late=late,edit_after=NULL
  WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k AND q.state='sent' AND
  ((claim IS NOT NULL AND q.run_id=run AND q.claim_id=claim AND q.card_kind IS NULL AND rev=q.task_revision)
   OR (claim IS NULL AND q.card_kind=kind AND rev>=q.shown_revision AND (dumich_connect.card_context(t,b,k)->>'revision')::bigint=rev));
  RETURN to_jsonb(FOUND);
 ELSIF op='defer' THEN
  UPDATE dumich_connect.telegram_task_dispatch q SET edit_after=now()+interval '30 minutes'
  WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k AND q.state='sent' AND q.card_kind IS NOT NULL;
 END IF;
 RETURN NULL;
END $$;
ALTER FUNCTION dumich_connect.card_context(text,uuid,uuid) OWNER TO dumich_card_acl;
ALTER FUNCTION dumich_connect.card_transition(uuid,text,text,text,text,text,uuid,bigint,text,text,text) OWNER TO dumich_card_acl;
ALTER FUNCTION dumich_connect.card_work(uuid,text,text,uuid,uuid,uuid,text,bigint,boolean) OWNER TO dumich_card_acl;
REVOKE ALL ON FUNCTION dumich_connect.card_context(text,uuid,uuid),dumich_connect.card_transition(uuid,text,text,text,text,text,uuid,bigint,text,text,text),dumich_connect.card_work(uuid,text,text,uuid,uuid,uuid,text,bigint,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.card_transition(uuid,text,text,text,text,text,uuid,bigint,text,text,text) TO dumich_app_dev;
GRANT EXECUTE ON FUNCTION dumich_connect.card_work(uuid,text,text,uuid,uuid,uuid,text,bigint,boolean) TO dumich_engine_worker;
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_card_acl;
REVOKE dumich_card_acl FROM CURRENT_USER;
COMMIT;
