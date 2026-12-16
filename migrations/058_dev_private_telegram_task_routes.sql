-- Read-only directory, restricted by existing group task authorization.
BEGIN;
SET LOCAL lock_timeout='3s';
GRANT dumich_card_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA dumich_connect TO dumich_card_acl;
GRANT SELECT(display_name) ON dumich_connect.telegram_external_contacts TO dumich_card_acl;
CREATE FUNCTION dumich_connect.private_task_routes(c uuid,secret text,sender text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb;
BEGIN
 IF sender IS NULL OR sender !~ '^[1-9][0-9]{0,19}$' THEN RETURN '[]'::jsonb; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('chat',v.chat_id,'nick',v.username,'name',v.display_name,'objectName',v.ctx->>'objectName','bot',v.ctx->>'bot') ORDER BY v.chat_id,v.username),'[]'::jsonb) INTO result
 FROM (
 SELECT e.chat_id,e.username,e.display_name,dumich_connect.group_task_context(c,secret,e.chat_id,sender,e.username) AS ctx
 FROM dumich_connect.telegram_external_contacts e
 JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=e.tenant_id AND w.connection_id=e.connection_id
 JOIN dumich_connect.notify_recipients r ON r.tenant_id=w.tenant_id AND r.connection_id=w.connection_id AND r.bot_id=w.bot_id AND r.opted_in AND r.chat_id=sender
 WHERE e.connection_id=c AND e.enabled AND w.state='active' AND w.secret_digest=secret
 ) v WHERE v.ctx IS NOT NULL;
 RETURN result;
END $fn$;
ALTER FUNCTION dumich_connect.private_task_routes(uuid,text,text) OWNER TO dumich_card_acl;
SET LOCAL ROLE dumich_card_acl;
REVOKE ALL ON FUNCTION dumich_connect.private_task_routes(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.private_task_routes(uuid,text,text) TO dumich_app_dev;
RESET ROLE;
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_card_acl;
REVOKE dumich_card_acl FROM CURRENT_USER;
COMMIT;
