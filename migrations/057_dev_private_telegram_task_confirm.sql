-- Private confirmation claim reuses the existing callback deduplication ledger.
BEGIN;
SET LOCAL lock_timeout='3s';
GRANT dumich_card_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA dumich_connect TO dumich_card_acl;
CREATE FUNCTION dumich_connect.claim_group_task(c uuid,secret text,ch text,sender text,nick text,bot text,origin text,upd text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE ctx jsonb; key text;
BEGIN
 IF origin IS NULL OR origin !~ '^[1-9][0-9]{0,19}$' OR upd IS NULL OR upd !~ '^[0-9]{1,20}$' THEN RETURN false; END IF;
 ctx:=dumich_connect.group_task_context(c,secret,ch,sender,nick);
 IF ctx IS NULL OR ctx->>'bot' IS DISTINCT FROM bot THEN RETURN false; END IF;
 key:=encode(sha256(convert_to(jsonb_build_array('private-group-task-v1',c,ch,sender,origin)::text,'UTF8')),'hex');
 INSERT INTO dumich_connect.card_updates(connection_id,update_id,callback_digest) VALUES(c,upd,key) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $fn$;
ALTER FUNCTION dumich_connect.claim_group_task(uuid,text,text,text,text,text,text,text) OWNER TO dumich_card_acl;
SET LOCAL ROLE dumich_card_acl;
REVOKE ALL ON FUNCTION dumich_connect.claim_group_task(uuid,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.claim_group_task(uuid,text,text,text,text,text,text,text) TO dumich_app_dev;
RESET ROLE;
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_card_acl;
REVOKE dumich_card_acl FROM CURRENT_USER;
-- The existing decision trigger runs first (alphabetical order). Preserve all existing date-only plans.
CREATE FUNCTION dumich_tasks.record_task_exact_deadline() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
DECLARE p jsonb; tm text;
BEGIN
 p:=nullif(current_setting('app.task_plan',true),'')::jsonb;
 IF p IS NULL OR NOT(p?'dueTime') OR NEW.source_key IS DISTINCT FROM p->>'key' OR p->>'task' IS DISTINCT FROM NEW.task_id::text THEN RETURN NEW; END IF;
 tm:=p->>'dueTime';
 IF tm IS NULL OR tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR NEW.audit_data->>'dueDate' IS DISTINCT FROM p->>'dueDate' THEN RAISE EXCEPTION 'Invalid exact deadline' USING ERRCODE='22023'; END IF;
 NEW.due_at:=((p->>'dueDate')::date+tm::time) AT TIME ZONE 'Europe/Moscow';
 NEW.audit_data:=NEW.audit_data||jsonb_build_object('dueTime',tm);
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION dumich_tasks.record_task_exact_deadline() FROM PUBLIC;
CREATE TRIGGER record_task_exact_deadline BEFORE INSERT ON dumich_tasks.tasks FOR EACH ROW EXECUTE FUNCTION dumich_tasks.record_task_exact_deadline();
COMMIT;
