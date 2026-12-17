-- Scoped metadata only. No raw text, ingestion, dispatch or permissions activation.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog;
CREATE ROLE dumich_mcp_telegram_reader NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_mcp_telegram_reader TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_org,dumich_tasks,dumich_business,dumich_connect,dumich_telegram TO dumich_mcp_telegram_reader;
GRANT CREATE ON SCHEMA dumich_telegram TO dumich_mcp_telegram_reader;
GRANT EXECUTE ON FUNCTION dumich_business.chatgpt_permissions() TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,object_id,active) ON dumich_org.objects TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,connection_id,object_id,revision,external_id,provider,enabled,state) ON dumich_connect.connections TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,connection_id,revision,state,updated_at) ON dumich_connect.telegram_webhooks TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,connection_id,revision,object_id,enabled,chat_id,created_at) ON dumich_connect.telegram_chat_bindings TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,chat_id,message_id,department,priority,received_at,review_status) ON dumich_telegram.inbox TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,chat_id,department,board_id) ON dumich_telegram.routes TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,chat_id,message_id,board_id,task_id) ON dumich_telegram.task_links TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,board_id,object_id) ON dumich_tasks.boards TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,board_id,actor_id) ON dumich_tasks.members TO dumich_mcp_telegram_reader;
GRANT SELECT(tenant_id,board_id,task_id,status) ON dumich_tasks.tasks TO dumich_mcp_telegram_reader;
DO $fn$
DECLARE tab regclass;
BEGIN
 FOREACH tab IN ARRAY ARRAY['dumich_org.objects','dumich_connect.connections','dumich_connect.telegram_webhooks','dumich_connect.telegram_chat_bindings','dumich_telegram.chats','dumich_telegram.inbox','dumich_telegram.routes','dumich_telegram.task_links','dumich_tasks.boards','dumich_tasks.members','dumich_tasks.tasks']::regclass[] LOOP
  EXECUTE format('CREATE POLICY mcp_tg_read ON %s FOR SELECT TO dumich_mcp_telegram_reader USING (tenant_id=current_setting(''app.tenant_id'',true))',tab);
 END LOOP;
END $fn$;
CREATE FUNCTION dumich_telegram.mcp_issue_snapshot(o uuid,s date,e date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); result jsonb;
BEGIN
 IF o IS NULL OR s IS NULL OR e IS NULL OR e<s OR e-s>30 OR NOT isfinite(s) OR NOT isfinite(e) THEN RAISE EXCEPTION 'Invalid interval' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(dumich_business.chatgpt_permissions()) g WHERE g->>'objectId'=o::text AND (g->'sections') ?& ARRAY['communications','tasks']) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 WITH candidates AS (
  SELECT ch.chat_id,coalesce(cb.object_id,x.object_id) AS object_id,greatest(w.updated_at,coalesce(cb.created_at,w.updated_at)) AS since
  FROM dumich_connect.connections x
  JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=x.tenant_id AND w.connection_id=x.connection_id AND w.revision=x.revision AND w.state='active'
  JOIN dumich_org.objects anchor ON anchor.tenant_id=x.tenant_id AND anchor.object_id=x.object_id AND anchor.active
  JOIN dumich_telegram.chats ch ON ch.tenant_id=x.tenant_id AND ch.enabled AND ch.notice_confirmed
  LEFT JOIN dumich_connect.telegram_chat_bindings cb ON cb.tenant_id=x.tenant_id AND cb.connection_id=x.connection_id AND cb.chat_id=ch.chat_id AND cb.enabled AND cb.revision=x.revision
  JOIN dumich_org.objects target ON target.tenant_id=x.tenant_id AND target.object_id=coalesce(cb.object_id,x.object_id) AND target.active
  WHERE x.tenant_id=t AND x.provider='telegram' AND x.enabled AND x.state='verified'
  AND (cb.chat_id IS NOT NULL OR (x.external_id=ch.chat_id AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings blocked WHERE blocked.tenant_id=t AND blocked.chat_id=ch.chat_id)))
 ), routes AS (
  SELECT chat_id,object_id,since FROM (SELECT candidates.*,count(*) OVER(PARTITION BY chat_id) AS n FROM candidates) unambiguous WHERE n=1 AND object_id=o
 ), eligible AS (
  SELECT i.received_at,i.chat_id,i.message_id,i.department,i.priority,i.review_status,b.board_id,task.task_id,task.status AS task_status
  FROM dumich_telegram.inbox i JOIN routes r ON r.chat_id=i.chat_id
  LEFT JOIN dumich_telegram.task_links l ON l.tenant_id=i.tenant_id AND l.chat_id=i.chat_id AND l.message_id=i.message_id
  LEFT JOIN dumich_telegram.routes rt ON rt.tenant_id=i.tenant_id AND rt.chat_id=i.chat_id AND rt.department=i.department
  JOIN dumich_tasks.boards b ON b.tenant_id=i.tenant_id AND b.board_id=CASE WHEN i.review_status='accepted' THEN l.board_id ELSE rt.board_id END AND b.object_id=o
  JOIN dumich_tasks.members member ON member.tenant_id=b.tenant_id AND member.board_id=b.board_id AND member.actor_id=a
  LEFT JOIN dumich_tasks.tasks task ON task.tenant_id=l.tenant_id AND task.board_id=l.board_id AND task.task_id=l.task_id
  WHERE i.tenant_id=t AND i.received_at>=r.since AND i.received_at>=(s::timestamp AT TIME ZONE 'UTC') AND i.received_at<((e+1)::timestamp AT TIME ZONE 'UTC')
  AND i.department IN ('safety','engineering','kitchen','service','warehouse','people','bar') AND i.priority IN ('urgent','normal')
  AND ((i.review_status='accepted' AND task.task_id IS NOT NULL) OR (i.review_status IN ('pending','dismissed') AND l.task_id IS NULL))
  ORDER BY i.received_at DESC,i.chat_id,i.message_id LIMIT 101
 ), bounded AS (SELECT * FROM eligible ORDER BY received_at DESC,chat_id,message_id LIMIT 100)
 SELECT jsonb_build_object('activeGroups',(SELECT count(*) FROM routes),'truncated',(SELECT count(*)>100 FROM eligible),
  'items',coalesce((SELECT jsonb_agg(jsonb_build_object('receivedAt',received_at,'department',department,'priority',priority,'reviewStatus',review_status,'boardId',board_id,'taskId',task_id,'taskStatus',task_status) ORDER BY received_at DESC,chat_id,message_id) FROM bounded),'[]'::jsonb)) INTO result;
 RETURN result;
END $fn$;
ALTER FUNCTION dumich_telegram.mcp_issue_snapshot(uuid,date,date) OWNER TO dumich_mcp_telegram_reader;
REVOKE ALL ON FUNCTION dumich_telegram.mcp_issue_snapshot(uuid,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_telegram.mcp_issue_snapshot(uuid,date,date) TO dumich_app_dev;
REVOKE CREATE ON SCHEMA dumich_telegram FROM dumich_mcp_telegram_reader;
REVOKE dumich_mcp_telegram_reader FROM CURRENT_USER;
COMMIT;
