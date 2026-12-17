-- Explicit board task delivery into the existing transactional Telegram outbox.
-- No automatic migration of old tasks, no direct send and no new credential access.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE ROLE dumich_board_delivery_acl NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_board_delivery_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_org,dumich_tasks,dumich_connect,dumich_telegram TO dumich_board_delivery_acl;
GRANT CREATE ON SCHEMA dumich_connect TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,auth_user_id,status,role) ON public.dumrauf_auth_memberships TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,object_id,name,active) ON dumich_org.objects TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,board_id,object_id) ON dumich_tasks.boards TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,board_id,actor_id,role) ON dumich_tasks.members TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,board_id,task_id,revision,assignee_id,status,due_at) ON dumich_tasks.tasks TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,connection_id,object_id,revision,external_id,provider,enabled,state,label) ON dumich_connect.connections TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,connection_id,revision,state,bot_id) ON dumich_connect.telegram_webhooks TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,connection_id,revision,object_id,enabled,chat_id) ON dumich_connect.telegram_chat_bindings TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,connection_id,actor_id,bot_id,opted_in,chat_id) ON dumich_connect.notify_recipients TO dumich_board_delivery_acl;
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_board_delivery_acl;
GRANT SELECT,INSERT ON dumich_connect.telegram_task_dispatch TO dumich_board_delivery_acl;
DO $fn$
DECLARE tab regclass;
BEGIN
 FOREACH tab IN ARRAY ARRAY['public.dumrauf_auth_memberships','dumich_org.objects','dumich_tasks.boards','dumich_tasks.members','dumich_tasks.tasks','dumich_connect.connections','dumich_connect.telegram_webhooks','dumich_connect.telegram_chat_bindings','dumich_connect.notify_recipients','dumich_telegram.chats']::regclass[] LOOP
  EXECUTE format('CREATE POLICY board_delivery_read ON %s FOR SELECT TO dumich_board_delivery_acl USING (tenant_id=current_setting(''app.tenant_id'',true))',tab);
 END LOOP;
END $fn$;
CREATE POLICY board_delivery_queue ON dumich_connect.telegram_task_dispatch TO dumich_board_delivery_acl USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_connect.can_board_delivery(b uuid) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships a JOIN dumich_tasks.members m ON m.tenant_id=a.tenant_id AND m.actor_id=a.auth_user_id
 WHERE a.tenant_id=current_setting('app.tenant_id',true) AND a.auth_user_id=current_setting('app.actor_id',true) AND a.status='active' AND a.role IN ('owner','admin') AND m.board_id=b AND m.role IN ('owner','editor'))
$fn$;
CREATE FUNCTION dumich_connect.board_delivery_routes(b uuid) RETURNS TABLE(connection_id uuid,chat_id text,revision bigint,label text)
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT x.connection_id,ch.chat_id,x.revision,o.name||' · '||x.label||' · группа …'||right(ch.chat_id,4)
 FROM dumich_tasks.boards board JOIN dumich_org.objects o ON o.tenant_id=board.tenant_id AND o.object_id=board.object_id AND o.active
 JOIN dumich_connect.connections x ON x.tenant_id=board.tenant_id AND x.provider='telegram' AND x.enabled AND x.state='verified'
 JOIN dumich_org.objects anchor ON anchor.tenant_id=x.tenant_id AND anchor.object_id=x.object_id AND anchor.active
 JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=x.tenant_id AND w.connection_id=x.connection_id AND w.revision=x.revision AND w.state='active'
 JOIN dumich_telegram.chats ch ON ch.tenant_id=x.tenant_id AND ch.enabled AND ch.notice_confirmed
 WHERE board.tenant_id=current_setting('app.tenant_id',true) AND board.board_id=b AND dumich_connect.can_board_delivery(b)
 AND (EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=x.tenant_id AND cb.connection_id=x.connection_id AND cb.chat_id=ch.chat_id AND cb.object_id=board.object_id AND cb.enabled AND cb.revision=x.revision)
 OR (x.external_id=ch.chat_id AND x.object_id=board.object_id AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=x.tenant_id AND cb.chat_id=ch.chat_id)))
 ORDER BY x.connection_id,ch.chat_id LIMIT 100
$fn$;
CREATE FUNCTION dumich_connect.board_delivery_status(b uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NOT dumich_connect.can_board_delivery(b) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('routes',(SELECT coalesce(jsonb_agg(jsonb_build_object('connectionId',r.connection_id,'chatId',r.chat_id,'revision',r.revision,'label',r.label)),'[]') FROM dumich_connect.board_delivery_routes(b) r),
 'deliveries',(SELECT coalesce(jsonb_agg(jsonb_build_object('taskId',q.task_id,'state',q.state,'sentAt',q.sent_at)),'[]') FROM (SELECT task_id,state,sent_at FROM dumich_connect.telegram_task_dispatch WHERE tenant_id=current_setting('app.tenant_id',true) AND board_id=b ORDER BY created_at DESC LIMIT 500) q));
END $fn$;
CREATE FUNCTION dumich_connect.enqueue_board_delivery(b uuid,k uuid,c uuid,ch text,rev bigint) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); result text;
BEGIN
 IF NOT dumich_connect.can_board_delivery(b) OR NOT EXISTS(SELECT 1 FROM dumich_connect.board_delivery_routes(b) r WHERE r.connection_id=c AND r.chat_id=ch AND r.revision=rev) THEN RAISE EXCEPTION 'Delivery route unavailable' USING ERRCODE='42501'; END IF;
 -- A lost response must not enqueue a second message or change its destination.
 SELECT q.state INTO result FROM dumich_connect.telegram_task_dispatch q WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k AND q.connection_id=c AND q.chat_id=ch AND q.connection_revision=rev;
 IF FOUND THEN RETURN result; END IF;
 INSERT INTO dumich_connect.telegram_task_dispatch(tenant_id,board_id,task_id,chat_id,approved_by,connection_id,connection_revision,object_id,task_revision,assignee_id)
 SELECT t,b,k,ch,a,c,rev,board.object_id,task.revision,task.assignee_id
 FROM dumich_tasks.tasks task JOIN dumich_tasks.boards board USING(tenant_id,board_id)
 JOIN public.dumrauf_auth_memberships employee ON employee.tenant_id=t AND employee.auth_user_id=task.assignee_id AND employee.status='active'
 JOIN dumich_tasks.members member ON member.tenant_id=t AND member.board_id=b AND member.actor_id=task.assignee_id
 JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=t AND w.connection_id=c AND w.revision=rev AND w.state='active'
 JOIN dumich_connect.notify_recipients r ON r.tenant_id=t AND r.connection_id=c AND r.actor_id=task.assignee_id AND r.opted_in AND r.bot_id=w.bot_id
 WHERE task.tenant_id=t AND task.board_id=b AND task.task_id=k AND task.status='new' AND task.due_at IS NOT NULL AND task.assignee_id IS NOT NULL
 ON CONFLICT(tenant_id,board_id,task_id) DO NOTHING;
 IF NOT FOUND THEN
  SELECT q.state INTO result FROM dumich_connect.telegram_task_dispatch q WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k AND q.connection_id=c AND q.chat_id=ch AND q.connection_revision=rev;
  IF FOUND THEN RETURN result; END IF;
  RAISE EXCEPTION 'Task or confirmed recipient unavailable' USING ERRCODE='42501';
 END IF;
 RETURN 'pending';
END $fn$;
ALTER FUNCTION dumich_connect.can_board_delivery(uuid) OWNER TO dumich_board_delivery_acl;
ALTER FUNCTION dumich_connect.board_delivery_routes(uuid) OWNER TO dumich_board_delivery_acl;
ALTER FUNCTION dumich_connect.board_delivery_status(uuid) OWNER TO dumich_board_delivery_acl;
ALTER FUNCTION dumich_connect.enqueue_board_delivery(uuid,uuid,uuid,text,bigint) OWNER TO dumich_board_delivery_acl;
REVOKE ALL ON FUNCTION dumich_connect.can_board_delivery(uuid),dumich_connect.board_delivery_routes(uuid),dumich_connect.board_delivery_status(uuid),dumich_connect.enqueue_board_delivery(uuid,uuid,uuid,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.board_delivery_status(uuid),dumich_connect.enqueue_board_delivery(uuid,uuid,uuid,text,bigint) TO dumich_app_dev;
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_board_delivery_acl;
REVOKE dumich_board_delivery_acl FROM CURRENT_USER;
COMMIT;
