-- Reuse the existing leased, idempotent dispatch queue for external employees. Dev only.
BEGIN;
SET LOCAL lock_timeout='3s';
-- @statement
GRANT dumich_board_delivery_acl,dumich_engine_internal TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
-- @statement
GRANT CREATE ON SCHEMA dumich_connect TO dumich_board_delivery_acl,dumich_engine_internal;
-- @statement
GRANT SELECT(tenant_id,connection_id,chat_id,username,enabled) ON dumich_connect.telegram_external_contacts TO dumich_board_delivery_acl;
-- @statement
GRANT SELECT(tenant_id,connection_id,chat_id,username,display_name,enabled) ON dumich_connect.telegram_external_contacts TO dumich_engine_internal;
-- @statement
GRANT SELECT(tenant_id,board_id,actor_id,role) ON dumich_tasks.members TO dumich_engine_internal;
-- @statement
GRANT SELECT(audit_data) ON dumich_tasks.tasks TO dumich_engine_internal;
-- @statement
CREATE POLICY external_contacts_board_delivery ON dumich_connect.telegram_external_contacts FOR SELECT TO dumich_board_delivery_acl USING(tenant_id=current_setting('app.tenant_id',true));
-- @statement
CREATE POLICY external_contacts_dispatch ON dumich_connect.telegram_external_contacts FOR SELECT TO dumich_engine_internal USING(true);
-- @statement
CREATE POLICY external_dispatch_member ON dumich_tasks.members FOR SELECT TO dumich_engine_internal USING(true);
-- @statement
CREATE FUNCTION dumich_connect.enqueue_external_delivery(b uuid,k uuid,c uuid,ch text,rev bigint,nick text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); existing record;
BEGIN
 nick:=lower(ltrim(btrim(nick),'@'));
 IF nick IS NULL OR nick !~ '^[a-z0-9_]{5,32}$' OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role='owner') OR NOT EXISTS(SELECT 1 FROM dumich_tasks.members WHERE tenant_id=t AND board_id=b AND actor_id=a AND role='owner') OR NOT EXISTS(SELECT 1 FROM dumich_connect.board_delivery_routes(b) r WHERE r.connection_id=c AND r.chat_id=ch AND r.revision=rev) THEN RAISE EXCEPTION 'Delivery route unavailable' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_external_contacts e WHERE e.tenant_id=t AND e.connection_id=c AND e.chat_id=ch AND e.username=nick AND e.enabled) THEN RAISE EXCEPTION 'Contact unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO dumich_connect.telegram_task_dispatch(tenant_id,board_id,task_id,chat_id,approved_by,connection_id,connection_revision,object_id,task_revision,assignee_id,external_username)
 SELECT t,b,k,ch,a,c,rev,board.object_id,task.revision,a,nick FROM dumich_tasks.tasks task JOIN dumich_tasks.boards board USING(tenant_id,board_id)
 JOIN dumich_connect.telegram_chat_bindings h ON h.tenant_id=t AND h.connection_id=c AND h.chat_id=ch AND h.object_id=board.object_id AND h.revision=rev AND h.enabled
 WHERE task.tenant_id=t AND task.board_id=b AND task.task_id=k AND task.status='new' AND task.due_at IS NOT NULL AND task.assignee_id=a AND task.revision BETWEEN 0 AND 999999999
 ON CONFLICT(tenant_id,board_id,task_id) DO NOTHING;
 IF FOUND THEN RETURN 'pending'; END IF;
 SELECT q.state,q.external_username,q.connection_id,q.chat_id,q.connection_revision INTO existing FROM dumich_connect.telegram_task_dispatch q WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k;
 IF FOUND AND existing.external_username=nick AND existing.connection_id=c AND existing.chat_id=ch AND existing.connection_revision=rev THEN RETURN existing.state; END IF;
 RAISE EXCEPTION 'Task unavailable or already routed' USING ERRCODE='42501';
END $fn$;
-- @statement
ALTER FUNCTION dumich_connect.enqueue_external_delivery(uuid,uuid,uuid,text,bigint,text) OWNER TO dumich_board_delivery_acl;
-- @statement
SET LOCAL ROLE dumich_board_delivery_acl;
-- @statement
REVOKE ALL ON FUNCTION dumich_connect.enqueue_external_delivery(uuid,uuid,uuid,text,bigint,text) FROM PUBLIC;
-- @statement
GRANT EXECUTE ON FUNCTION dumich_connect.enqueue_external_delivery(uuid,uuid,uuid,text,bigint,text) TO dumich_app_dev;
-- @statement
RESET ROLE;
-- @statement
SET LOCAL ROLE dumich_engine_internal;
-- @statement
CREATE OR REPLACE FUNCTION dumich_connect.dispatch_data(t text, b uuid, k uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT jsonb_build_object('tenantId',q.tenant_id,'actorId',q.approved_by,'connectionId',q.connection_id,
 'connectionRevision',q.connection_revision::text,'objectId',q.object_id,'registryObjectId',x.object_id,
 'boardId',q.board_id,'taskId',q.task_id,'chatId',q.chat_id,'botId',w.bot_id,'recipientId',CASE WHEN q.external_username IS NULL THEN r.chat_id ELSE e.username END,
 'recipientRevision',r.revision::text,'taskRevision',task.revision::text,
 'title',task.title,'objectName',o.name,'deadline',task.due_at) || CASE WHEN q.external_username IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('externalUsername',e.username,'externalName',e.display_name,'criteria',left(task.audit_data->>'criterion',500)) END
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
 LEFT JOIN dumich_connect.telegram_external_contacts e ON e.tenant_id=q.tenant_id AND e.connection_id=q.connection_id AND e.chat_id=q.chat_id AND e.username=q.external_username AND e.enabled
 WHERE q.tenant_id=t AND q.board_id=b AND q.task_id=k AND q.state IN ('pending','sending')
 AND (q.external_username IS NULL OR (e.username IS NOT NULL AND q.assignee_id=q.approved_by AND a.role='owner'
 AND EXISTS(SELECT 1 FROM dumich_tasks.members owner WHERE owner.tenant_id=q.tenant_id AND owner.board_id=q.board_id AND owner.actor_id=q.approved_by AND owner.role='owner')))
 AND task.revision=q.task_revision AND task.assignee_id=q.assignee_id AND task.status='new' AND task.due_at IS NOT NULL
 AND (EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=q.tenant_id AND cb.connection_id=q.connection_id AND cb.chat_id=q.chat_id AND cb.object_id=q.object_id AND cb.enabled AND cb.revision=x.revision)
 OR (x.external_id=q.chat_id AND x.object_id=q.object_id AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings cb WHERE cb.tenant_id=q.tenant_id AND cb.chat_id=q.chat_id)))
$function$;
-- @statement
RESET ROLE;
-- @statement
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_board_delivery_acl,dumich_engine_internal;
-- @statement
REVOKE dumich_board_delivery_acl,dumich_engine_internal FROM CURRENT_USER;
COMMIT;
