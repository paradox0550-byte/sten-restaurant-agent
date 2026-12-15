-- Dev candidate. Explicit group approval + personal opt-in; encrypted direct task replies only.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
CREATE ROLE dumich_reply_acl NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
CREATE ROLE dumich_reply_purge NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_reply_acl,dumich_reply_purge TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_org,dumich_tasks,dumich_business,dumich_connect,dumich_telegram TO dumich_reply_acl;
GRANT USAGE ON SCHEMA dumich_telegram,dumich_connect TO dumich_reply_purge;
GRANT CREATE ON SCHEMA dumich_telegram TO dumich_reply_acl,dumich_reply_purge;
GRANT USAGE ON SCHEMA dumich_telegram TO dumich_engine_worker;
CREATE TABLE dumich_telegram.reply_groups(
 tenant_id text NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),connection_id uuid NOT NULL,chat_id text NOT NULL,object_id uuid NOT NULL,
 connection_revision bigint NOT NULL,retention_days integer NOT NULL CHECK(retention_days BETWEEN 1 AND 30),
 consent_from timestamptz NOT NULL DEFAULT now(),consent_until timestamptz NOT NULL,approved_by text NOT NULL,
 PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,connection_id,chat_id),
 CHECK(consent_until>consent_from AND consent_until<=consent_from+interval '720 hours'));
CREATE TABLE dumich_telegram.reply_optins(
 tenant_id text NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),group_id uuid NOT NULL,actor_id text NOT NULL,recipient_revision bigint NOT NULL,
 consent_from timestamptz NOT NULL DEFAULT now(),consent_until timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,group_id,actor_id),
 FOREIGN KEY(tenant_id,group_id) REFERENCES dumich_telegram.reply_groups(tenant_id,id) ON DELETE CASCADE,
 CHECK(consent_until>consent_from AND consent_until<=consent_from+interval '720 hours'));
CREATE TABLE dumich_telegram.task_replies(
 tenant_id text NOT NULL,consent_id uuid NOT NULL,connection_id uuid NOT NULL,chat_id text NOT NULL,message_id text NOT NULL CHECK(message_id ~ '^[1-9][0-9]{0,19}$'),
 board_id uuid NOT NULL,task_id uuid NOT NULL,assignment_epoch bigint NOT NULL,received_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,
 key_version text NOT NULL CHECK(key_version ~ '^[A-Za-z0-9_-]{1,40}$'),iv text NOT NULL CHECK(iv ~ '^[A-Za-z0-9+/]{16}$'),
 ciphertext text NOT NULL CHECK(length(ciphertext) BETWEEN 4 AND 2732 AND ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$'),
 tag text NOT NULL CHECK(tag ~ '^[A-Za-z0-9+/]{22}==$'),
 PRIMARY KEY(tenant_id,connection_id,chat_id,message_id),
 FOREIGN KEY(tenant_id,consent_id) REFERENCES dumich_telegram.reply_optins(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,board_id,task_id) REFERENCES dumich_tasks.tasks(tenant_id,board_id,task_id) ON DELETE CASCADE,
 CHECK(expires_at>received_at AND expires_at<=received_at+interval '720 hours'));
CREATE INDEX task_replies_expiry ON dumich_telegram.task_replies(expires_at);
CREATE INDEX task_replies_task ON dumich_telegram.task_replies(tenant_id,board_id,task_id,received_at DESC);
DO $fn$ DECLARE tab regclass;BEGIN
 FOREACH tab IN ARRAY ARRAY['dumich_telegram.reply_groups','dumich_telegram.reply_optins','dumich_telegram.task_replies']::regclass[] LOOP
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON %s FROM PUBLIC,dumich_app_dev,dumich_engine_worker',tab);
  EXECUTE format('GRANT SELECT,INSERT,DELETE ON %s TO dumich_reply_acl',tab);
  EXECUTE format('CREATE POLICY reply_own ON %s TO dumich_reply_acl USING(tenant_id=current_setting(''app.tenant_id'',true)) WITH CHECK(tenant_id=current_setting(''app.tenant_id'',true))',tab);
 END LOOP;
END $fn$;
GRANT SELECT(tenant_id,auth_user_id,role,status) ON public.dumrauf_auth_memberships TO dumich_reply_acl;
GRANT SELECT(tenant_id,object_id,name,active) ON dumich_org.objects TO dumich_reply_acl;
GRANT SELECT(tenant_id,board_id,object_id) ON dumich_tasks.boards TO dumich_reply_acl;
GRANT SELECT(tenant_id,board_id,actor_id,role) ON dumich_tasks.members TO dumich_reply_acl;
GRANT SELECT(tenant_id,board_id,task_id,assignee_id,status,notify_assignment_epoch,notify_assignment_at) ON dumich_tasks.tasks TO dumich_reply_acl;
GRANT SELECT(tenant_id,connection_id,object_id,revision,external_id,provider,enabled,state) ON dumich_connect.connections TO dumich_reply_acl;
GRANT SELECT(tenant_id,connection_id,revision,state,bot_id,secret_digest,updated_at) ON dumich_connect.telegram_webhooks TO dumich_reply_acl;
GRANT SELECT(tenant_id,connection_id,revision,object_id,enabled,chat_id,created_at) ON dumich_connect.telegram_chat_bindings TO dumich_reply_acl;
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_reply_acl;
GRANT SELECT(tenant_id,connection_id,actor_id,chat_id,bot_id,opted_in,revision) ON dumich_connect.notify_recipients TO dumich_reply_acl;
GRANT SELECT(tenant_id,connection_id,connection_revision,object_id,chat_id,board_id,task_id,assignee_id,telegram_message_id,state,sent_at,card_kind) ON dumich_connect.telegram_task_dispatch TO dumich_reply_acl;
GRANT EXECUTE ON FUNCTION dumich_business.chatgpt_permissions() TO dumich_reply_acl;
GRANT INSERT(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) ON public.dumrauf_runtime_audit TO dumich_reply_acl;
CREATE POLICY reply_consent_audit ON public.dumrauf_runtime_audit FOR INSERT TO dumich_reply_acl WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
DO $fn$ DECLARE tab regclass;BEGIN
 FOREACH tab IN ARRAY ARRAY['public.dumrauf_auth_memberships','dumich_org.objects','dumich_tasks.boards','dumich_tasks.members','dumich_tasks.tasks','dumich_connect.connections','dumich_connect.telegram_chat_bindings','dumich_telegram.chats','dumich_connect.notify_recipients','dumich_connect.telegram_task_dispatch']::regclass[] LOOP
  EXECUTE format('CREATE POLICY reply_context_read ON %s FOR SELECT TO dumich_reply_acl USING(tenant_id=current_setting(''app.tenant_id'',true))',tab);
 END LOOP;
END $fn$;
-- Only the isolated function role resolves a webhook secret; no public/app direct access.
CREATE POLICY reply_webhook_read ON dumich_connect.telegram_webhooks FOR SELECT TO dumich_reply_acl USING(true);
CREATE FUNCTION dumich_telegram.reply_routes() RETURNS TABLE(connection_id uuid,chat_id text,object_id uuid,revision bigint,object_name text,bot_id text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 WITH candidates AS (
 SELECT x.connection_id,ch.chat_id,coalesce(cb.object_id,x.object_id) object_id,x.revision,target.name object_name,w.bot_id,count(*) OVER(PARTITION BY ch.chat_id) n
 FROM dumich_connect.connections x
 JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=x.tenant_id AND w.connection_id=x.connection_id AND w.revision=x.revision AND w.state='active'
 JOIN dumich_org.objects anchor ON anchor.tenant_id=x.tenant_id AND anchor.object_id=x.object_id AND anchor.active
 JOIN dumich_telegram.chats ch ON ch.tenant_id=x.tenant_id AND ch.enabled AND ch.notice_confirmed
 LEFT JOIN dumich_connect.telegram_chat_bindings cb ON cb.tenant_id=x.tenant_id AND cb.connection_id=x.connection_id AND cb.chat_id=ch.chat_id AND cb.enabled AND cb.revision=x.revision
 JOIN dumich_org.objects target ON target.tenant_id=x.tenant_id AND target.object_id=coalesce(cb.object_id,x.object_id) AND target.active
 WHERE x.tenant_id=current_setting('app.tenant_id',true) AND x.enabled AND x.provider='telegram' AND x.state='verified'
 AND (cb.chat_id IS NOT NULL OR (x.external_id=ch.chat_id AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings blocked WHERE blocked.tenant_id=x.tenant_id AND blocked.chat_id=ch.chat_id))))
 SELECT connection_id,chat_id,object_id,revision,object_name,bot_id FROM candidates WHERE n=1
$fn$;
CREATE FUNCTION dumich_telegram.reply_consent(op text,k uuid,ch text,g uuid,days integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); r text; route record; grp record; recipient bigint;
BEGIN
 SELECT role INTO r FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin','manager');
 IF r IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF op='list' THEN
  RETURN jsonb_build_object('admin',r IN ('owner','admin'),
    'routes',CASE WHEN r IN ('owner','admin') THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('connectionId',x.connection_id,'chatId',x.chat_id,'objectName',x.object_name,'groupId',p.id,'retentionDays',p.retention_days,'expiresAt',p.consent_until,'enabled',coalesce(p.consent_until>now() AND p.connection_revision=x.revision AND p.object_id=x.object_id,false)) ORDER BY x.object_name,x.chat_id),'[]') FROM dumich_telegram.reply_routes() x LEFT JOIN dumich_telegram.reply_groups p ON p.tenant_id=t AND p.connection_id=x.connection_id AND p.chat_id=x.chat_id) ELSE '[]'::jsonb END,
    'revocableGroups',CASE WHEN r IN ('owner','admin') THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('connectionId',p.connection_id,'chatId',p.chat_id,'objectName',o.name,'expiresAt',p.consent_until) ORDER BY p.id),'[]') FROM dumich_telegram.reply_groups p LEFT JOIN dumich_org.objects o ON o.tenant_id=p.tenant_id AND o.object_id=p.object_id WHERE p.tenant_id=t AND NOT EXISTS(SELECT 1 FROM dumich_telegram.reply_routes() x WHERE x.connection_id=p.connection_id AND x.chat_id=p.chat_id)) ELSE '[]'::jsonb END,
    'revocableOptins',(SELECT coalesce(jsonb_agg(jsonb_build_object('groupId',p.id,'objectName',o.name,'chatLabel','…'||right(p.chat_id,4)) ORDER BY p.id),'[]') FROM dumich_telegram.reply_optins v JOIN dumich_telegram.reply_groups p ON p.tenant_id=v.tenant_id AND p.id=v.group_id LEFT JOIN dumich_org.objects o ON o.tenant_id=p.tenant_id AND o.object_id=p.object_id WHERE v.tenant_id=t AND v.actor_id=a),
    'groups',(SELECT coalesce(jsonb_agg(jsonb_build_object('groupId',p.id,'objectName',x.object_name,'chatLabel','…'||right(p.chat_id,4),'retentionDays',p.retention_days,'expiresAt',p.consent_until,'optedIn',coalesce(v.consent_until>now() AND v.recipient_revision=n.revision,false)) ORDER BY x.object_name,p.id),'[]')
    FROM dumich_telegram.reply_groups p JOIN dumich_telegram.reply_routes() x ON x.connection_id=p.connection_id AND x.chat_id=p.chat_id AND x.object_id=p.object_id AND x.revision=p.connection_revision
    JOIN dumich_connect.notify_recipients n ON n.tenant_id=t AND n.connection_id=p.connection_id AND n.actor_id=a AND n.opted_in AND n.bot_id=x.bot_id
    LEFT JOIN dumich_telegram.reply_optins v ON v.tenant_id=t AND v.group_id=p.id AND v.actor_id=a
    WHERE p.tenant_id=t AND p.consent_until>now() AND EXISTS(SELECT 1 FROM dumich_tasks.boards b JOIN dumich_tasks.members m USING(tenant_id,board_id) WHERE b.tenant_id=t AND b.object_id=p.object_id AND m.actor_id=a)));
 END IF;
 IF op IN ('enable','disable') THEN
  IF r NOT IN ('owner','admin') OR k IS NULL OR ch IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||k::text||':'||ch,0));
  IF op='enable' THEN
   IF days IS NULL OR days NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Invalid retention' USING ERRCODE='22023'; END IF;
   SELECT * INTO route FROM dumich_telegram.reply_routes() x WHERE x.connection_id=k AND x.chat_id=ch;
   IF NOT FOUND THEN RAISE EXCEPTION 'Group unavailable' USING ERRCODE='42501'; END IF;
   IF EXISTS(SELECT 1 FROM dumich_telegram.reply_groups WHERE tenant_id=t AND connection_id=k AND chat_id=ch AND consent_until>now()) THEN RAISE EXCEPTION 'Revoke previous policy first' USING ERRCODE='22023'; END IF;
   DELETE FROM dumich_telegram.reply_groups WHERE tenant_id=t AND connection_id=k AND chat_id=ch;
   INSERT INTO dumich_telegram.reply_groups(tenant_id,connection_id,chat_id,object_id,connection_revision,retention_days,consent_until,approved_by) VALUES(t,k,ch,route.object_id,route.revision,days,now()+interval '720 hours',a);
  ELSE DELETE FROM dumich_telegram.reply_groups WHERE tenant_id=t AND connection_id=k AND chat_id=ch;
  END IF;
 ELSIF op IN ('opt_in','stop') THEN
  IF g IS NULL THEN RAISE EXCEPTION 'Invalid group' USING ERRCODE='22023'; END IF;
  IF op='stop' THEN DELETE FROM dumich_telegram.reply_optins WHERE tenant_id=t AND group_id=g AND actor_id=a;
  ELSE
   SELECT p.* ,x.bot_id INTO grp FROM dumich_telegram.reply_groups p JOIN dumich_telegram.reply_routes() x ON x.connection_id=p.connection_id AND x.chat_id=p.chat_id AND x.object_id=p.object_id AND x.revision=p.connection_revision WHERE p.tenant_id=t AND p.id=g AND p.consent_until>now();
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM dumich_tasks.boards b JOIN dumich_tasks.members m USING(tenant_id,board_id) WHERE b.tenant_id=t AND b.object_id=grp.object_id AND m.actor_id=a) THEN RAISE EXCEPTION 'Group unavailable' USING ERRCODE='42501'; END IF;
   SELECT revision INTO recipient FROM dumich_connect.notify_recipients WHERE tenant_id=t AND connection_id=grp.connection_id AND actor_id=a AND opted_in AND bot_id=grp.bot_id;
   IF recipient IS NULL THEN RAISE EXCEPTION 'Recipient unavailable' USING ERRCODE='42501'; END IF;
   IF EXISTS(SELECT 1 FROM dumich_telegram.reply_optins WHERE tenant_id=t AND group_id=g AND actor_id=a AND recipient_revision=recipient AND consent_until>now()) THEN RETURN jsonb_build_object('ok',true); END IF;
   DELETE FROM dumich_telegram.reply_optins WHERE tenant_id=t AND group_id=g AND actor_id=a;
   INSERT INTO dumich_telegram.reply_optins(tenant_id,group_id,actor_id,recipient_revision,consent_until) VALUES(t,g,a,recipient,grp.consent_until);
  END IF;
 ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'telegram.reply.consent',now(),a,'success',jsonb_build_object('operation',op));
 RETURN jsonb_build_object('ok',true);
END $fn$;
-- Same context reconstructed on ingest and read. No text from Telegram is trusted as identity or consent.
CREATE FUNCTION dumich_telegram.reply_context(b uuid,k uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('tenantId',q.tenant_id,'objectId',q.object_id,'connectionId',q.connection_id,'connectionRevision',q.connection_revision,
 'chatId',q.chat_id,'boardId',b,'taskId',k,'assigneeId',d.assignee_id,'assigneeTelegramId',n.chat_id,'botId',x.bot_id,'cardMessageId',q.telegram_message_id,
 'assignmentEpoch',d.notify_assignment_epoch,'consentId',v.id,'consentRevision',1,'retentionDays',p.retention_days,
 'consentFrom',date_trunc('milliseconds',greatest(p.consent_from,v.consent_from)),'consentUntil',date_trunc('milliseconds',least(p.consent_until,v.consent_until)),'sentAt',date_trunc('milliseconds',q.sent_at),'taskStatus',d.status,
 'webhookVerified',true,'connectionActive',true,'bindingCurrent',true,'objectActive',true,'groupNoticeConfirmed',true,'groupReplyCollectionAllowed',true,
 'assigneeActive',true,'assigneeOnBoard',true,'assigneeReplyOptIn',true,'recipientBindingCurrent',true,'dispatchCurrent',true)
 FROM dumich_connect.telegram_task_dispatch q JOIN dumich_tasks.tasks d USING(tenant_id,board_id,task_id)
 JOIN dumich_tasks.boards board ON board.tenant_id=q.tenant_id AND board.board_id=q.board_id AND board.object_id=q.object_id
 JOIN dumich_telegram.reply_routes() x ON x.connection_id=q.connection_id AND x.chat_id=q.chat_id AND x.object_id=q.object_id AND x.revision=q.connection_revision
 JOIN dumich_telegram.reply_groups p ON p.tenant_id=q.tenant_id AND p.connection_id=x.connection_id AND p.chat_id=x.chat_id AND p.object_id=x.object_id AND p.connection_revision=x.revision AND p.consent_until>now()
 JOIN dumich_telegram.reply_optins v ON v.tenant_id=q.tenant_id AND v.group_id=p.id AND v.actor_id=d.assignee_id AND v.consent_until>now()
 JOIN dumich_connect.notify_recipients n ON n.tenant_id=q.tenant_id AND n.connection_id=q.connection_id AND n.actor_id=d.assignee_id AND n.opted_in AND n.bot_id=x.bot_id AND n.revision=v.recipient_revision
 JOIN public.dumrauf_auth_memberships u ON u.tenant_id=q.tenant_id AND u.auth_user_id=d.assignee_id AND u.status='active' AND u.role IN ('owner','admin','manager')
 JOIN dumich_tasks.members m ON m.tenant_id=q.tenant_id AND m.board_id=q.board_id AND m.actor_id=d.assignee_id
 WHERE q.tenant_id=current_setting('app.tenant_id',true) AND q.board_id=b AND q.task_id=k AND q.state='sent' AND q.card_kind IS NOT NULL
 AND q.assignee_id=d.assignee_id AND q.telegram_message_id IS NOT NULL AND q.sent_at IS NOT NULL AND d.notify_assignment_at<=q.sent_at
$fn$;
CREATE FUNCTION dumich_telegram.reply_capture(c uuid,secret text,ch text,card text,sender text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text; v jsonb; b uuid; k uuid;
BEGIN
 SELECT tenant_id INTO t FROM dumich_connect.telegram_webhooks WHERE connection_id=c AND secret_digest=secret AND state='active';
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM set_config('app.tenant_id',t,true);PERFORM set_config('app.actor_id','',true);
 SELECT q.board_id,q.task_id INTO b,k FROM dumich_connect.telegram_task_dispatch q WHERE q.tenant_id=t AND q.connection_id=c AND q.chat_id=ch AND q.telegram_message_id=card AND q.state='sent';
 IF NOT FOUND THEN RETURN NULL; END IF;
 v:=dumich_telegram.reply_context(b,k);
 IF v IS NULL OR v->>'assigneeTelegramId' IS DISTINCT FROM sender THEN RETURN NULL; END IF;
 RETURN v;
END $fn$;
CREATE FUNCTION dumich_telegram.reply_store(c uuid,secret text,ch text,card text,sender text,ctx jsonb,e jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v jsonb; t text; s timestamptz; expiry timestamptz;
BEGIN
 v:=dumich_telegram.reply_capture(c,secret,ch,card,sender);
 IF v IS NULL OR v IS DISTINCT FROM ctx THEN RETURN false; END IF;
 t:=v->>'tenantId';s:=(e->>'receivedAt')::timestamptz;expiry:=(e->>'expiresAt')::timestamptz;
 IF e IS NULL OR jsonb_typeof(e)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(e))<>7 OR NOT e ?& ARRAY['messageId','receivedAt','expiresAt','keyVersion','iv','ciphertext','tag'] OR
 s IS NULL OR expiry IS NULL OR s<greatest((v->>'consentFrom')::timestamptz,(v->>'sentAt')::timestamptz,now()-interval '24 hours') OR s>now() OR
 expiry IS DISTINCT FROM least(s+((v->>'retentionDays')::int * interval '24 hours'),(v->>'consentUntil')::timestamptz) OR expiry<=now() THEN RETURN false; END IF;
 INSERT INTO dumich_telegram.task_replies VALUES(t,(v->>'consentId')::uuid,c,ch,e->>'messageId',(v->>'boardId')::uuid,(v->>'taskId')::uuid,(v->>'assignmentEpoch')::bigint,s,expiry,e->>'keyVersion',e->>'iv',e->>'ciphertext',e->>'tag') ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $fn$;
CREATE FUNCTION dumich_telegram.reply_read(o uuid,k uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); expiry timestamptz; d jsonb;
BEGIN
 SELECT (g->>'expiresAt')::timestamptz INTO expiry FROM jsonb_array_elements(dumich_business.chatgpt_permissions()) g WHERE g->>'objectId'=o::text AND (g->'sections') ?& ARRAY['tasks','communications'];
 IF expiry IS NULL OR expiry<=now() THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_tasks.tasks task JOIN dumich_tasks.boards board USING(tenant_id,board_id) JOIN dumich_tasks.members m USING(tenant_id,board_id) WHERE task.tenant_id=t AND task.task_id=k AND board.object_id=o AND m.actor_id=a) THEN RAISE EXCEPTION 'Task unavailable' USING ERRCODE='42501'; END IF;
 WITH eligible AS (
 SELECT e.*,v.ctx FROM dumich_telegram.task_replies e
 JOIN dumich_tasks.boards board ON board.tenant_id=e.tenant_id AND board.board_id=e.board_id AND board.object_id=o
 JOIN dumich_tasks.members m ON m.tenant_id=e.tenant_id AND m.board_id=e.board_id AND m.actor_id=a
 CROSS JOIN LATERAL (SELECT dumich_telegram.reply_context(e.board_id,e.task_id) ctx) v
 WHERE e.tenant_id=t AND e.task_id=k AND e.expires_at>now() AND v.ctx IS NOT NULL AND v.ctx->>'consentId'=e.consent_id::text AND (v.ctx->>'assignmentEpoch')::bigint=e.assignment_epoch
 ORDER BY e.received_at DESC,e.message_id LIMIT 26
 )
 SELECT jsonb_build_object('grantExpiresAt',expiry,'truncated',(SELECT count(*)>25 FROM eligible),'rows',
 coalesce((SELECT jsonb_agg(jsonb_build_object('context',ctx,'record',jsonb_build_object('messageId',message_id,'receivedAt',received_at,'expiresAt',expires_at,'keyVersion',key_version,'iv',iv,'ciphertext',ciphertext,'tag',tag)) ORDER BY received_at DESC,message_id) FROM (SELECT * FROM eligible ORDER BY received_at DESC,message_id LIMIT 25) bounded),'[]'::jsonb)) INTO d;
 RETURN d;
END $fn$;
-- Cross-tenant TTL maintenance: only expired ciphertext, only with a live autonomous engine lease.
GRANT SELECT(expires_at),DELETE ON dumich_telegram.task_replies TO dumich_reply_purge;
CREATE POLICY reply_expired_select ON dumich_telegram.task_replies FOR SELECT TO dumich_reply_purge USING(expires_at<=now());
CREATE POLICY reply_expired_delete ON dumich_telegram.task_replies FOR DELETE TO dumich_reply_purge USING(expires_at<=now());
GRANT SELECT(singleton,run_id,lease_until) ON dumich_connect.engine_control TO dumich_reply_purge;
CREATE POLICY reply_purge_lease ON dumich_connect.engine_control FOR SELECT TO dumich_reply_purge USING(true);
CREATE FUNCTION dumich_telegram.purge_expired_replies(run uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE n integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dumich_connect.engine_control WHERE singleton AND run_id=run AND lease_until>now()) THEN RAISE EXCEPTION 'Lease required' USING ERRCODE='42501'; END IF;
 DELETE FROM dumich_telegram.task_replies WHERE expires_at<=now();
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $fn$;
ALTER FUNCTION dumich_telegram.reply_routes() OWNER TO dumich_reply_acl;
ALTER FUNCTION dumich_telegram.reply_consent(text,uuid,text,uuid,integer) OWNER TO dumich_reply_acl;
ALTER FUNCTION dumich_telegram.reply_context(uuid,uuid) OWNER TO dumich_reply_acl;
ALTER FUNCTION dumich_telegram.reply_capture(uuid,text,text,text,text) OWNER TO dumich_reply_acl;
ALTER FUNCTION dumich_telegram.reply_store(uuid,text,text,text,text,jsonb,jsonb) OWNER TO dumich_reply_acl;
ALTER FUNCTION dumich_telegram.reply_read(uuid,uuid) OWNER TO dumich_reply_acl;
ALTER FUNCTION dumich_telegram.purge_expired_replies(uuid) OWNER TO dumich_reply_purge;
REVOKE ALL ON FUNCTION dumich_telegram.reply_routes(),dumich_telegram.reply_consent(text,uuid,text,uuid,integer),dumich_telegram.reply_context(uuid,uuid),dumich_telegram.reply_capture(uuid,text,text,text,text),dumich_telegram.reply_store(uuid,text,text,text,text,jsonb,jsonb),dumich_telegram.reply_read(uuid,uuid),dumich_telegram.purge_expired_replies(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_telegram.reply_consent(text,uuid,text,uuid,integer),dumich_telegram.reply_capture(uuid,text,text,text,text),dumich_telegram.reply_store(uuid,text,text,text,text,jsonb,jsonb),dumich_telegram.reply_read(uuid,uuid) TO dumich_app_dev;
GRANT EXECUTE ON FUNCTION dumich_telegram.purge_expired_replies(uuid) TO dumich_engine_worker;
REVOKE CREATE ON SCHEMA dumich_telegram FROM dumich_reply_acl,dumich_reply_purge;
REVOKE dumich_reply_acl,dumich_reply_purge FROM CURRENT_USER;
COMMIT;
