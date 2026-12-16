-- Dev: external group button responses are evidence, not authentication. Owner alone approves task changes.
BEGIN;
SET LOCAL lock_timeout='3s';
-- @statement
ALTER TABLE dumich_connect.telegram_task_dispatch ADD COLUMN external_username text CHECK(external_username ~ '^[a-z0-9_]{5,32}$');
-- @statement
CREATE TABLE dumich_connect.telegram_external_actions (
 tenant_id text NOT NULL, board_id uuid NOT NULL, task_id uuid NOT NULL, connection_id uuid NOT NULL, update_id text NOT NULL CHECK(update_id ~ '^[0-9]{1,20}$'),
 expected_username text NOT NULL, sender_id text NOT NULL CHECK(sender_id ~ '^[1-9][0-9]{0,19}$'), sender_username text, sender_name text NOT NULL CHECK(length(sender_name)<=200),
 action text NOT NULL CHECK(action IN ('accept','delay','done')), task_revision bigint NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
 decision text NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','accept','reject')), reviewed_at timestamptz, reviewed_by text, review_note text, new_due_date date,
 PRIMARY KEY(connection_id,update_id), UNIQUE(tenant_id,board_id,task_id,task_revision,sender_id,action),
 FOREIGN KEY(tenant_id,board_id,task_id) REFERENCES dumich_tasks.tasks(tenant_id,board_id,task_id) ON DELETE CASCADE
);
-- @statement
ALTER TABLE dumich_connect.telegram_external_actions ENABLE ROW LEVEL SECURITY;
-- @statement
ALTER TABLE dumich_connect.telegram_external_actions FORCE ROW LEVEL SECURITY;
-- @statement
REVOKE ALL ON dumich_connect.telegram_external_actions FROM PUBLIC,dumich_app_dev,dumich_engine_worker;
-- @statement
GRANT dumich_card_acl,dumich_telegram_contacts_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
-- @statement
GRANT CREATE ON SCHEMA dumich_connect TO dumich_card_acl,dumich_telegram_contacts_acl;
-- @statement
GRANT SELECT(tenant_id,connection_id,chat_id,username,enabled) ON dumich_connect.telegram_external_contacts TO dumich_card_acl;
-- @statement
CREATE POLICY external_contacts_card_read ON dumich_connect.telegram_external_contacts FOR SELECT TO dumich_card_acl USING(true);
-- @statement
GRANT INSERT ON dumich_connect.telegram_external_actions TO dumich_card_acl;
-- @statement
CREATE POLICY external_actions_callback_insert ON dumich_connect.telegram_external_actions FOR INSERT TO dumich_card_acl WITH CHECK(true);
-- @statement
GRANT USAGE ON SCHEMA dumich_tasks TO dumich_telegram_contacts_acl;
-- @statement
GRANT SELECT(tenant_id,board_id,actor_id,role) ON dumich_tasks.members TO dumich_telegram_contacts_acl;
-- @statement
GRANT SELECT(tenant_id,board_id,task_id,title,status,revision,due_at,audit_data),UPDATE(status,revision,due_at,audit_data) ON dumich_tasks.tasks TO dumich_telegram_contacts_acl;
-- @statement
GRANT SELECT,UPDATE(decision,reviewed_at,reviewed_by,review_note,new_due_date) ON dumich_connect.telegram_external_actions TO dumich_telegram_contacts_acl;
-- @statement
CREATE POLICY external_actions_member_read ON dumich_tasks.members FOR SELECT TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true));
-- @statement
CREATE POLICY external_actions_task_read ON dumich_tasks.tasks FOR SELECT TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true));
-- @statement
CREATE POLICY external_actions_task_update ON dumich_tasks.tasks FOR UPDATE TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
-- @statement
CREATE POLICY external_actions_owner_read ON dumich_connect.telegram_external_actions FOR SELECT TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true));
-- @statement
CREATE POLICY external_actions_owner_review ON dumich_connect.telegram_external_actions FOR UPDATE TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
-- @statement
CREATE FUNCTION dumich_connect.capture_external_action(c uuid, secret text, ch text, msg text, bot text, sender text, nick text, label text, k uuid, rev bigint, op text, upd text) RETURNS text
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
 WHERE d.connection_id=c AND d.chat_id=ch AND d.telegram_message_id=msg AND d.task_id=k AND d.task_revision=rev AND d.state='sent' AND t.status<>'done';
 IF NOT FOUND THEN RETURN 'denied'; END IF;
 INSERT INTO dumich_connect.telegram_external_actions(tenant_id,board_id,task_id,connection_id,update_id,expected_username,sender_id,sender_username,sender_name,action,task_revision)
 VALUES(q.tenant_id,q.board_id,q.task_id,c,upd,q.external_username,sender,CASE WHEN lower(coalesce(nick,'')) ~ '^[a-z0-9_]{5,32}$' THEN lower(nick) ELSE NULL END,left(coalesce(label,''),200),op,q.revision)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN 'duplicate'; END IF;
 RETURN 'recorded';
END $fn$;
-- @statement
CREATE FUNCTION dumich_connect.external_action_admin(op text,c uuid DEFAULT NULL,upd text DEFAULT NULL,choice text DEFAULT NULL,day date DEFAULT NULL,note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); ev record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=t AND m.auth_user_id=a AND m.status='active' AND m.role='owner') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF op='list' THEN
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.received_at DESC),'[]'::jsonb) FROM (
   SELECT e.connection_id,e.update_id,e.board_id,e.task_id,k.title,e.expected_username,e.sender_username,e.sender_name,e.sender_id,e.action,e.task_revision,e.received_at,e.decision,e.reviewed_at,e.review_note,e.new_due_date,k.status AS task_status,k.due_at,
   coalesce(e.sender_username=e.expected_username,false) AS username_matches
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
-- @statement
ALTER FUNCTION dumich_connect.capture_external_action(uuid,text,text,text,text,text,text,text,uuid,bigint,text,text) OWNER TO dumich_card_acl;
-- @statement
ALTER FUNCTION dumich_connect.external_action_admin(text,uuid,text,text,date,text) OWNER TO dumich_telegram_contacts_acl;
-- @statement
SET LOCAL ROLE dumich_card_acl;
-- @statement
REVOKE ALL ON FUNCTION dumich_connect.capture_external_action(uuid,text,text,text,text,text,text,text,uuid,bigint,text,text) FROM PUBLIC;
-- @statement
GRANT EXECUTE ON FUNCTION dumich_connect.capture_external_action(uuid,text,text,text,text,text,text,text,uuid,bigint,text,text) TO dumich_app_dev;
-- @statement
RESET ROLE;
-- @statement
SET LOCAL ROLE dumich_telegram_contacts_acl;
-- @statement
REVOKE ALL ON FUNCTION dumich_connect.external_action_admin(text,uuid,text,text,date,text) FROM PUBLIC;
-- @statement
GRANT EXECUTE ON FUNCTION dumich_connect.external_action_admin(text,uuid,text,text,date,text) TO dumich_app_dev;
-- @statement
RESET ROLE;
-- @statement
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_card_acl,dumich_telegram_contacts_acl;
-- @statement
REVOKE dumich_card_acl,dumich_telegram_contacts_acl FROM CURRENT_USER;
COMMIT;
