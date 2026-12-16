-- Explicit group commands only; no draft/message body stored. Existing callback ACL and task outbox.
BEGIN;
SET LOCAL lock_timeout='3s';
GRANT dumich_card_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA dumich_connect TO dumich_card_acl;
CREATE FUNCTION dumich_connect.group_task_context(c uuid,secret text,ch text,sender text,nick text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb; matches int;
BEGIN
 IF sender IS NULL OR sender !~ '^[1-9][0-9]{0,19}$' OR nick IS NULL OR nick !~ '^[a-z0-9_]{5,32}$' THEN RETURN NULL; END IF;
 SELECT count(*), (jsonb_agg(jsonb_build_object('tenant',x.tenant_id,'actor',r.actor_id,'board',board.board_id,'object',o.object_id,'objectName',o.name,'bot',w.bot_id,'revision',x.revision::text)))->0 INTO matches,result
 FROM dumich_connect.telegram_webhooks w
 JOIN dumich_connect.connections x USING(tenant_id,connection_id)
 JOIN dumich_org.objects anchor ON anchor.tenant_id=x.tenant_id AND anchor.object_id=x.object_id AND anchor.active
 JOIN dumich_connect.telegram_chat_bindings h ON h.tenant_id=x.tenant_id AND h.connection_id=x.connection_id AND h.revision=x.revision AND h.enabled AND h.chat_id=ch
 JOIN dumich_org.objects o ON o.tenant_id=h.tenant_id AND o.object_id=h.object_id AND o.active
 JOIN dumich_telegram.chats g ON g.tenant_id=h.tenant_id AND g.chat_id=h.chat_id AND g.enabled AND g.notice_confirmed
 JOIN dumich_connect.notify_recipients r ON r.tenant_id=x.tenant_id AND r.connection_id=x.connection_id AND r.chat_id=sender AND r.bot_id=w.bot_id AND r.opted_in
 JOIN public.dumrauf_auth_memberships a ON a.tenant_id=r.tenant_id AND a.auth_user_id=r.actor_id AND a.status='active' AND a.role='owner'
 JOIN dumich_tasks.boards board ON board.tenant_id=o.tenant_id AND board.object_id=o.object_id
 JOIN dumich_tasks.members member ON member.tenant_id=board.tenant_id AND member.board_id=board.board_id AND member.actor_id=a.auth_user_id AND member.role='owner'
 JOIN dumich_connect.telegram_external_contacts e ON e.tenant_id=h.tenant_id AND e.connection_id=h.connection_id AND e.chat_id=h.chat_id AND e.username=nick AND e.enabled
 WHERE w.connection_id=c AND w.secret_digest=secret AND w.state='active' AND w.revision=x.revision AND x.provider='telegram' AND x.enabled AND x.state='verified';
 IF matches<>1 THEN RETURN NULL; END IF;
 RETURN result;
END $fn$;
ALTER FUNCTION dumich_connect.group_task_context(uuid,text,text,text,text) OWNER TO dumich_card_acl;
SET LOCAL ROLE dumich_card_acl;
REVOKE ALL ON FUNCTION dumich_connect.group_task_context(uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.group_task_context(uuid,text,text,text,text) TO dumich_app_dev;
RESET ROLE;
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_card_acl;
REVOKE dumich_card_acl FROM CURRENT_USER;
COMMIT;
