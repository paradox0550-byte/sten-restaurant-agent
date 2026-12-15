-- Forward-only history. No inference from current status or historical imports.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog;
-- Managed PG may give the existing administrator ADMIN but not SET.
-- Temporary ownership transfer only inside this transaction, as in 044.
DO $$ BEGIN
 PERFORM set_config('app.restore_set','unchanged',true);
 IF NOT pg_has_role(current_user,'dumich_board_acl','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid='dumich_board_acl'::regrole AND member=current_user::regrole AND admin_option)
   THEN RAISE EXCEPTION 'role administration required'; END IF;
  PERFORM set_config('app.restore_set',CASE WHEN EXISTS(
   SELECT FROM pg_auth_members WHERE roleid='dumich_board_acl'::regrole AND member=current_user::regrole AND grantor=current_user::regrole
  ) THEN 'disable' ELSE 'remove' END,true);
  IF current_setting('app.restore_set')='remove' THEN
   GRANT dumich_board_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  ELSE
   GRANT dumich_board_acl TO CURRENT_USER WITH SET TRUE;
  END IF;
 END IF;
 PERFORM set_config('app.restore_create',has_schema_privilege('dumich_board_acl','dumich_tasks','CREATE')::text,true);
END $$;
GRANT CREATE ON SCHEMA dumich_tasks TO dumich_board_acl;
CREATE TABLE dumich_tasks.lifecycle_events(
 tenant_id text NOT NULL, board_id uuid NOT NULL, object_id uuid, task_id uuid NOT NULL,
 revision bigint NOT NULL, occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 event text NOT NULL CHECK(event IN ('created','submitted','returned','completed','accepted')),
 PRIMARY KEY(tenant_id,board_id,task_id,revision,event));
CREATE INDEX lifecycle_window ON dumich_tasks.lifecycle_events(tenant_id,object_id,board_id,occurred_at);
ALTER TABLE dumich_tasks.lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_tasks.lifecycle_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_tasks.lifecycle_events FROM PUBLIC,dumich_app_dev;
GRANT INSERT ON dumich_tasks.lifecycle_events TO dumich_board_acl;
GRANT SELECT ON dumich_tasks.lifecycle_events TO dumich_app_dev;
CREATE POLICY lifecycle_insert ON dumich_tasks.lifecycle_events FOR INSERT TO dumich_board_acl
 WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY lifecycle_read ON dumich_tasks.lifecycle_events FOR SELECT TO dumich_app_dev
 USING(tenant_id=current_setting('app.tenant_id',true) AND EXISTS(
 SELECT 1 FROM dumich_tasks.boards b WHERE b.tenant_id=lifecycle_events.tenant_id
 AND b.board_id=lifecycle_events.board_id AND b.object_id IS NOT DISTINCT FROM lifecycle_events.object_id
 AND dumich_tasks.board_role(b.tenant_id,b.board_id) IS NOT NULL));
CREATE FUNCTION dumich_tasks.record_lifecycle() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE events text[]; obj uuid; previous_tenant text:=current_setting('app.tenant_id',true);
BEGIN
 IF TG_RELID<>'dumich_tasks.tasks'::regclass THEN RAISE EXCEPTION 'invalid event source'; END IF;
 IF TG_OP='INSERT' THEN events:=ARRAY['created'];
 ELSIF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW;
 ELSIF NEW.status='review' THEN events:=ARRAY['submitted'];
 ELSIF NEW.status='done' THEN
  events:=ARRAY['completed'];
  IF OLD.status='review' AND NEW.audit_data#>>'{acceptance,decision}'='accept'
     AND NEW.audit_data->'acceptance' IS DISTINCT FROM OLD.audit_data->'acceptance' THEN
   events:=events||ARRAY['accepted'];
  END IF;
 ELSIF OLD.status='review' AND NEW.status='in_progress' THEN events:=ARRAY['returned'];
 ELSE RETURN NEW; END IF;
 -- A privileged import may have no session tenant. The row has already
 -- passed the source write policy. Restore the caller setting before returning.
 PERFORM set_config('app.tenant_id',NEW.tenant_id,true);
 SELECT object_id INTO STRICT obj FROM dumich_tasks.boards
 WHERE tenant_id=NEW.tenant_id AND board_id=NEW.board_id;
 INSERT INTO dumich_tasks.lifecycle_events(tenant_id,board_id,object_id,task_id,revision,event,occurred_at)
 SELECT NEW.tenant_id,NEW.board_id,obj,NEW.task_id,NEW.revision,unnest(events),statement_timestamp();
 PERFORM set_config('app.tenant_id',coalesce(previous_tenant,''),true);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION dumich_tasks.record_lifecycle() FROM PUBLIC;
CREATE TRIGGER task_lifecycle AFTER INSERT OR UPDATE OF status ON dumich_tasks.tasks
 FOR EACH ROW EXECUTE FUNCTION dumich_tasks.record_lifecycle();
ALTER FUNCTION dumich_tasks.record_lifecycle() OWNER TO dumich_board_acl;
DO $$ BEGIN
 IF NOT current_setting('app.restore_create')::boolean THEN
  REVOKE CREATE ON SCHEMA dumich_tasks FROM dumich_board_acl;
 END IF;
 IF current_setting('app.restore_set')='disable' THEN
  GRANT dumich_board_acl TO CURRENT_USER WITH SET FALSE;
 ELSIF current_setting('app.restore_set')='remove' THEN
  REVOKE dumich_board_acl FROM CURRENT_USER;
 END IF;
END $$;
COMMIT;
