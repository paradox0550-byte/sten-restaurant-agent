-- Verified employee registration without public username. Existing username contacts remain unchanged.
BEGIN;
SET LOCAL lock_timeout='3s';
GRANT dumich_card_acl,dumich_telegram_contacts_acl,dumich_engine_internal TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA dumich_connect TO dumich_card_acl,dumich_telegram_contacts_acl,dumich_engine_internal;
ALTER TABLE dumich_connect.telegram_external_contacts ADD CONSTRAINT external_verified_id_key CHECK (username !~ '^id_[1-9][0-9]{0,19}$' OR (telegram_user_id IS NOT NULL AND username='id_'||telegram_user_id));
GRANT SELECT(telegram_user_id), INSERT(tenant_id,connection_id,chat_id,username,display_name,department,telegram_user_id,verified_at) ON dumich_connect.telegram_external_contacts TO dumich_card_acl;
GRANT SELECT(telegram_user_id) ON dumich_connect.telegram_external_contacts TO dumich_engine_internal;
CREATE POLICY external_contacts_register_id ON dumich_connect.telegram_external_contacts FOR INSERT TO dumich_card_acl WITH CHECK(telegram_user_id IS NOT NULL AND username='id_'||telegram_user_id AND verified_at IS NOT NULL);
CREATE FUNCTION dumich_connect.registration_context(c uuid,secret text,ch text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb; matches int;
BEGIN
 SELECT count(*), (jsonb_agg(jsonb_build_object('tenant',x.tenant_id,'actor',r.actor_id,'director',r.chat_id,'board',board.board_id,'object',o.object_id,'objectName',o.name,'bot',w.bot_id,'revision',x.revision::text)))->0 INTO matches,result
 FROM dumich_connect.telegram_webhooks w
 JOIN dumich_connect.connections x USING(tenant_id,connection_id)
 JOIN dumich_org.objects anchor ON anchor.tenant_id=x.tenant_id AND anchor.object_id=x.object_id AND anchor.active
 JOIN dumich_connect.telegram_chat_bindings h ON h.tenant_id=x.tenant_id AND h.connection_id=x.connection_id AND h.revision=x.revision AND h.enabled AND h.chat_id=ch
 JOIN dumich_org.objects o ON o.tenant_id=h.tenant_id AND o.object_id=h.object_id AND o.active
 JOIN dumich_telegram.chats g ON g.tenant_id=h.tenant_id AND g.chat_id=h.chat_id AND g.enabled AND g.notice_confirmed
 JOIN dumich_connect.notify_recipients r ON r.tenant_id=x.tenant_id AND r.connection_id=x.connection_id AND r.bot_id=w.bot_id AND r.opted_in
 JOIN public.dumrauf_auth_memberships a ON a.tenant_id=r.tenant_id AND a.auth_user_id=r.actor_id AND a.status='active' AND a.role='owner'
 JOIN dumich_tasks.boards board ON board.tenant_id=o.tenant_id AND board.object_id=o.object_id
 JOIN dumich_tasks.members member ON member.tenant_id=board.tenant_id AND member.board_id=board.board_id AND member.actor_id=a.auth_user_id AND member.role='owner'
 WHERE w.connection_id=c AND w.secret_digest=secret AND w.state='active' AND w.revision=x.revision AND x.provider='telegram' AND x.enabled AND x.state='verified';
 IF matches<>1 THEN RETURN NULL; END IF;
 RETURN result;
END $fn$;
ALTER FUNCTION dumich_connect.registration_context(uuid,text,text) OWNER TO dumich_card_acl;
SET LOCAL ROLE dumich_card_acl;
REVOKE ALL ON FUNCTION dumich_connect.registration_context(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.registration_context(uuid,text,text) TO dumich_app_dev;
CREATE FUNCTION dumich_connect.register_external_id(c uuid,secret text,ch text,director text,person text,label text,dept text,request text,upd text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE ctx jsonb; key text;
BEGIN
 IF person IS NULL OR person !~ '^[1-9][0-9]{0,19}$' OR director=person OR label IS NULL OR length(btrim(label)) NOT BETWEEN 1 AND 120 OR label ~ '[[:cntrl:]]' OR dept NOT IN ('kitchen','service','bar','director','cancel') OR request IS NULL OR request !~ '^[0-9]{1,20}$' OR upd IS NULL OR upd !~ '^[0-9]{1,20}$' THEN RETURN 'denied'; END IF;
 ctx:=dumich_connect.registration_context(c,secret,ch);
 IF ctx IS NULL OR ctx->>'director' IS DISTINCT FROM director THEN RETURN 'denied'; END IF;
 key:=encode(sha256(convert_to(jsonb_build_array('external-id-registration-v1',c,ch,person,request)::text,'UTF8')),'hex');
 INSERT INTO dumich_connect.card_updates(connection_id,update_id,callback_digest) VALUES(c,upd,key) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN 'duplicate'; END IF;
 IF dept='cancel' THEN RETURN 'cancelled'; END IF;
 INSERT INTO dumich_connect.telegram_external_contacts(tenant_id,connection_id,chat_id,username,display_name,department,telegram_user_id,verified_at)
 VALUES(ctx->>'tenant',c,ch,'id_'||person,btrim(label),dept,person,now()) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN 'existing'; END IF;
 RETURN 'registered';
END $fn$;
REVOKE ALL ON FUNCTION dumich_connect.register_external_id(uuid,text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.register_external_id(uuid,text,text,text,text,text,text,text,text) TO dumich_app_dev;
CREATE OR REPLACE FUNCTION dumich_connect.capture_external_action(c uuid, secret text, ch text, msg text, bot text, sender text, nick text, label text, k uuid, rev bigint, op text, upd text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE q record;
BEGIN
 IF op NOT IN ('accept','delay','done') OR sender IS NULL OR sender !~ '^[1-9][0-9]{0,19}$' OR upd IS NULL OR upd !~ '^[0-9]{1,20}$' THEN RETURN 'denied'; END IF;
 SELECT d.tenant_id,d.board_id,d.task_id,d.external_username,t.revision INTO q
 FROM dumich_connect.telegram_task_dispatch d
 JOIN dumich_connect.telegram_webhooks w ON w.tenant_id=d.tenant_id AND w.connection_id=d.connection_id AND w.revision=d.connection_revision AND w.state='active' AND w.secret_digest=secret AND w.bot_id=bot
 JOIN dumich_connect.connections x ON x.tenant_id=d.tenant_id AND x.connection_id=d.connection_id AND x.revision=d.connection_revision AND x.provider='telegram' AND x.enabled AND x.state='verified'
 JOIN dumich_connect.telegram_chat_bindings b ON b.tenant_id=d.tenant_id AND b.connection_id=d.connection_id AND b.chat_id=d.chat_id AND b.object_id=d.object_id AND b.enabled AND b.revision=d.connection_revision
 JOIN dumich_telegram.chats g ON g.tenant_id=d.tenant_id AND g.chat_id=d.chat_id AND g.enabled AND g.notice_confirmed
 JOIN dumich_connect.telegram_external_contacts e ON e.tenant_id=d.tenant_id AND e.connection_id=d.connection_id AND e.chat_id=d.chat_id AND e.username=d.external_username AND e.enabled
 JOIN dumich_tasks.tasks t ON t.tenant_id=d.tenant_id AND t.board_id=d.board_id AND t.task_id=d.task_id
 JOIN dumich_tasks.boards board ON board.tenant_id=d.tenant_id AND board.board_id=d.board_id AND board.object_id=d.object_id
 JOIN public.dumrauf_auth_memberships a ON a.tenant_id=d.tenant_id AND a.auth_user_id=d.approved_by AND a.role='owner' AND a.status='active'
 JOIN dumich_tasks.members m ON m.tenant_id=d.tenant_id AND m.board_id=d.board_id AND m.actor_id=d.approved_by AND m.role='owner'
 WHERE d.connection_id=c AND d.chat_id=ch AND d.telegram_message_id=msg AND d.task_id=k AND d.task_revision=rev AND d.state='sent' AND t.status<>'done' AND (e.telegram_user_id IS NULL OR e.telegram_user_id=sender);
 IF NOT FOUND THEN RETURN 'denied'; END IF;
 INSERT INTO dumich_connect.telegram_external_actions(tenant_id,board_id,task_id,connection_id,update_id,expected_username,sender_id,sender_username,sender_name,action,task_revision)
 VALUES(q.tenant_id,q.board_id,q.task_id,c,upd,q.external_username,sender,CASE WHEN lower(coalesce(nick,'')) ~ '^[a-z0-9_]{5,32}$' THEN lower(nick) ELSE NULL END,left(coalesce(label,''),200),op,q.revision)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN 'duplicate'; END IF;
 RETURN 'recorded';
END $fn$;
RESET ROLE;
SET LOCAL ROLE dumich_telegram_contacts_acl;
CREATE OR REPLACE FUNCTION dumich_connect.manage_external_contacts(op text,c uuid DEFAULT NULL,ch text DEFAULT NULL,nick text DEFAULT NULL,label text DEFAULT NULL,dept text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=t AND m.auth_user_id=a AND m.status='active' AND m.role='owner') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF op='list' THEN
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.username,x.chat_id),'[]'::jsonb) FROM (SELECT e.connection_id,e.chat_id,e.username,e.display_name,e.department,e.enabled,e.verified_at,e.telegram_user_id FROM dumich_connect.telegram_external_contacts e WHERE e.tenant_id=t LIMIT 500) x);
 END IF;
 nick:=lower(ltrim(btrim(nick),'@'));
 IF c IS NULL OR ch IS NULL OR nick IS NULL OR nick !~ '^[a-z0-9_]{5,32}$' THEN RAISE EXCEPTION 'Invalid contact' USING ERRCODE='22023'; END IF;
 IF op='disable' THEN
  UPDATE dumich_connect.telegram_external_contacts e SET enabled=false WHERE e.tenant_id=t AND e.connection_id=c AND e.chat_id=ch AND e.username=nick RETURNING to_jsonb(e)-'telegram_user_id'-'tenant_id' INTO result;
 ELSIF op='save' THEN
  IF label IS NULL OR length(btrim(label)) NOT BETWEEN 1 AND 120 OR dept IS NULL OR dept NOT IN ('safety','engineering','kitchen','service','warehouse','people','bar','director') THEN RAISE EXCEPTION 'Invalid contact' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS(SELECT 1 FROM dumich_connect.connections x JOIN dumich_connect.telegram_chat_bindings b ON b.tenant_id=x.tenant_id AND b.connection_id=x.connection_id AND b.revision=x.revision JOIN dumich_telegram.chats g ON g.tenant_id=b.tenant_id AND g.chat_id=b.chat_id WHERE x.tenant_id=t AND x.connection_id=c AND x.provider='telegram' AND x.enabled AND x.state='verified' AND b.chat_id=ch AND b.enabled AND g.enabled AND g.notice_confirmed) THEN RAISE EXCEPTION 'Chat unavailable' USING ERRCODE='42501'; END IF;
  IF nick ~ '^id_[1-9][0-9]{0,19}$' THEN
   UPDATE dumich_connect.telegram_external_contacts e SET display_name=btrim(label),department=dept,enabled=true WHERE e.tenant_id=t AND e.connection_id=c AND e.chat_id=ch AND e.username=nick AND e.telegram_user_id=substring(nick from 4) RETURNING to_jsonb(e)-'tenant_id' INTO result;
   IF NOT FOUND THEN RAISE EXCEPTION 'Verified Telegram ID required' USING ERRCODE='42501'; END IF;
   RETURN result;
  END IF;
  INSERT INTO dumich_connect.telegram_external_contacts AS e(tenant_id,connection_id,chat_id,username,display_name,department) VALUES(t,c,ch,nick,btrim(label),dept)
  ON CONFLICT(tenant_id,connection_id,chat_id,username) DO UPDATE SET display_name=EXCLUDED.display_name,department=EXCLUDED.department,enabled=true
  RETURNING to_jsonb(e)-'telegram_user_id'-'tenant_id' INTO result;
 ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023';
 END IF;
 RETURN result;
END $fn$;
CREATE OR REPLACE FUNCTION dumich_connect.external_action_admin(op text,c uuid DEFAULT NULL,upd text DEFAULT NULL,choice text DEFAULT NULL,day date DEFAULT NULL,note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); ev record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=t AND m.auth_user_id=a AND m.status='active' AND m.role='owner') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF op='list' THEN
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.received_at DESC),'[]'::jsonb) FROM (
   SELECT e.connection_id,e.update_id,e.board_id,e.task_id,k.title,e.expected_username,e.sender_username,e.sender_name,e.sender_id,e.action,e.task_revision,e.received_at,e.decision,e.reviewed_at,e.review_note,e.new_due_date,k.status AS task_status,k.due_at,
   coalesce(CASE WHEN e.expected_username ~ '^id_[1-9][0-9]{0,19}$' THEN e.expected_username='id_'||e.sender_id ELSE e.sender_username=e.expected_username END,false) AS username_matches
   FROM dumich_connect.telegram_external_actions e JOIN dumich_tasks.tasks k USING(tenant_id,board_id,task_id)
   JOIN dumich_tasks.members m ON m.tenant_id=e.tenant_id AND m.board_id=e.board_id AND m.actor_id=a AND m.role='owner'
   WHERE e.tenant_id=t ORDER BY e.received_at DESC LIMIT 100) x);
 END IF;
 IF op<>'review' OR choice IS NULL OR choice NOT IN ('accept','reject') OR length(btrim(coalesce(note,'')))>500 THEN RAISE EXCEPTION 'Invalid review' USING ERRCODE='22023'; END IF;
 SELECT e.* INTO ev FROM dumich_connect.telegram_external_actions e JOIN dumich_tasks.members m ON m.tenant_id=e.tenant_id AND m.board_id=e.board_id AND m.actor_id=a AND m.role='owner'
 WHERE e.tenant_id=t AND e.connection_id=c AND e.update_id=upd AND e.decision='pending' FOR UPDATE OF e;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable action' USING ERRCODE='42501'; END IF;
 IF choice='accept' THEN
  IF ev.action='delay' THEN
   IF day IS NULL OR day<(now() AT TIME ZONE 'Europe/Moscow')::date OR length(btrim(coalesce(note,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'New date and reason required' USING ERRCODE='22023'; END IF;
   UPDATE dumich_tasks.tasks SET due_at=((day+1)::timestamp AT TIME ZONE 'Europe/Moscow')-interval '1 second',revision=revision+1,
    audit_data=CASE WHEN audit_data IS NULL THEN NULL ELSE audit_data||jsonb_build_object('dueDate',day::text,'telegramDelayReason',btrim(note)) END
   WHERE tenant_id=t AND board_id=ev.board_id AND task_id=ev.task_id AND revision=ev.task_revision AND status<>'done' AND due_at<((day+1)::timestamp AT TIME ZONE 'Europe/Moscow')-interval '1 second';
  ELSE
   UPDATE dumich_tasks.tasks SET status=CASE ev.action WHEN 'accept' THEN 'in_progress' ELSE 'review' END,revision=revision+1
   WHERE tenant_id=t AND board_id=ev.board_id AND task_id=ev.task_id AND revision=ev.task_revision AND ((ev.action='accept' AND status='new') OR (ev.action='done' AND status IN ('new','in_progress')));
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task changed or unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 UPDATE dumich_connect.telegram_external_actions SET decision=choice,reviewed_at=now(),reviewed_by=a,review_note=nullif(btrim(coalesce(note,'')),''),new_due_date=CASE WHEN ev.action='delay' AND choice='accept' THEN day ELSE NULL END
 WHERE tenant_id=t AND connection_id=c AND update_id=upd;
 RETURN jsonb_build_object('decision',choice,'taskId',ev.task_id);
END $fn$;
RESET ROLE;
SET LOCAL ROLE dumich_engine_internal;
CREATE OR REPLACE FUNCTION dumich_connect.dispatch_data(t text, b uuid, k uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT jsonb_build_object('tenantId',q.tenant_id,'actorId',q.approved_by,'connectionId',q.connection_id,
 'connectionRevision',q.connection_revision::text,'objectId',q.object_id,'registryObjectId',x.object_id,
 'boardId',q.board_id,'taskId',q.task_id,'chatId',q.chat_id,'botId',w.bot_id,'recipientId',CASE WHEN q.external_username IS NULL THEN r.chat_id ELSE e.username END,
 'recipientRevision',r.revision::text,'taskRevision',task.revision::text,
 'title',task.title,'objectName',o.name,'deadline',task.due_at) || CASE WHEN q.external_username IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('externalUsername',e.username,'externalName',e.display_name,'externalUserId',e.telegram_user_id,'criteria',left(task.audit_data->>'criterion',500)) END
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
RESET ROLE;
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_card_acl,dumich_telegram_contacts_acl,dumich_engine_internal;
REVOKE dumich_card_acl,dumich_telegram_contacts_acl,dumich_engine_internal FROM CURRENT_USER;
COMMIT;
