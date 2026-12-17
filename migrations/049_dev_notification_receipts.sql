-- Upgrade the existing leased queue. No new scheduler or automatic opt-in.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog;
-- Managed PG may give the existing administrator ADMIN but not SET.
-- Temporary ownership transfer only inside this transaction, as in 044.
DO $$ BEGIN
 PERFORM set_config('app.restore_set','unchanged',true);
 IF NOT pg_has_role(current_user,'dumich_notify_internal','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid='dumich_notify_internal'::regrole AND member=current_user::regrole AND admin_option)
   THEN RAISE EXCEPTION 'role administration required'; END IF;
  PERFORM set_config('app.restore_set',CASE WHEN EXISTS(
   SELECT FROM pg_auth_members WHERE roleid='dumich_notify_internal'::regrole AND member=current_user::regrole AND grantor=current_user::regrole
  ) THEN 'disable' ELSE 'remove' END,true);
  IF current_setting('app.restore_set')='remove' THEN
   GRANT dumich_notify_internal TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  ELSE
   GRANT dumich_notify_internal TO CURRENT_USER WITH SET TRUE;
  END IF;
 END IF;
 PERFORM set_config('app.restore_create',has_schema_privilege('dumich_notify_internal','dumich_connect','CREATE')::text,true);
END $$;
GRANT CREATE ON SCHEMA dumich_connect TO dumich_notify_internal;
ALTER TABLE dumich_connect.notify_queue ADD COLUMN telegram_message_id bigint
 CHECK(telegram_message_id IS NULL OR (telegram_message_id>0 AND state='sent'));
GRANT SELECT(tenant_id,board_id,object_id,event,occurred_at) ON dumich_tasks.lifecycle_events TO dumich_notify_internal;
CREATE POLICY daily_events ON dumich_tasks.lifecycle_events FOR SELECT TO dumich_notify_internal
 USING(tenant_id=current_setting('app.tenant_id',true));

CREATE FUNCTION dumich_connect.notify_payload_scoped(t text,k uuid,lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p jsonb:=dumich_connect.notify_payload(t,k,lease); q dumich_connect.notify_queue;
 obj uuid; tz text; stats jsonb; flow jsonb; previous_tenant text:=current_setting('app.tenant_id',true);
BEGIN
 IF p IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO q FROM dumich_connect.notify_queue WHERE tenant_id=t AND id=k AND claim_id=lease AND state='claimed';
 IF NOT FOUND THEN RETURN NULL; END IF;
 obj:=(p#>>'{scope,objectId}')::uuid;
 IF NOT EXISTS(SELECT FROM dumich_tasks.members m JOIN dumich_tasks.boards b USING(tenant_id,board_id)
  WHERE m.tenant_id=t AND b.object_id=obj AND m.actor_id=q.recipient_id
   AND (q.kind='daily_report' OR m.board_id=q.board_id)) THEN RETURN NULL; END IF;
 IF q.kind<>'daily_report' THEN RETURN p; END IF;
 tz:=p#>>'{data,timezone}';
 PERFORM set_config('app.tenant_id',t,true);
 SELECT jsonb_build_object('total',count(*),'open',count(*) FILTER(WHERE z.status<>'done'),
  'overdue',count(*) FILTER(WHERE z.status<>'done' AND z.due_at<=now()),
  'done',count(*) FILTER(WHERE z.status='done'),'createdToday',count(*) FILTER(WHERE (z.created_at AT TIME ZONE tz)::date=q.local_day))
 INTO stats FROM dumich_tasks.tasks z JOIN dumich_tasks.boards b USING(tenant_id,board_id)
 JOIN dumich_tasks.members m USING(tenant_id,board_id)
 WHERE b.tenant_id=t AND b.object_id=obj AND m.actor_id=q.recipient_id;
 SELECT jsonb_build_object('completed',count(*) FILTER(WHERE e.event='completed'),
  'accepted',count(*) FILTER(WHERE e.event='accepted'),'submitted',count(*) FILTER(WHERE e.event='submitted'),
  'returned',count(*) FILTER(WHERE e.event='returned'))
 INTO flow FROM dumich_tasks.lifecycle_events e JOIN dumich_tasks.boards b USING(tenant_id,board_id)
 JOIN dumich_tasks.members m USING(tenant_id,board_id)
 WHERE b.tenant_id=t AND b.object_id=obj AND e.object_id=obj AND m.actor_id=q.recipient_id
 AND e.occurred_at>=(q.local_day::timestamp AT TIME ZONE tz) AND e.occurred_at<=now();
 PERFORM set_config('app.tenant_id',coalesce(previous_tenant,''),true);
 RETURN jsonb_set(jsonb_set(p,'{data,stats}',stats),'{data,flow}',flow);
END $$;

CREATE FUNCTION dumich_connect.notify_finish_verified(t text,k uuid,lease uuid,outcome text,retry_seconds integer,msg bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (outcome='sent' AND (msg IS NULL OR msg<=0)) OR (outcome<>'sent' AND msg IS NOT NULL)
 THEN RAISE EXCEPTION 'invalid receipt' USING ERRCODE='22023'; END IF;
 IF NOT dumich_connect.notify_finish(t,k,lease,outcome,retry_seconds) THEN RETURN false; END IF;
 IF outcome='sent' THEN
  UPDATE dumich_connect.notify_queue SET telegram_message_id=msg WHERE tenant_id=t AND id=k AND state='sent';
  IF NOT FOUND THEN RAISE EXCEPTION 'receipt unavailable'; END IF;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION dumich_connect.notify_payload_scoped(text,uuid,uuid),dumich_connect.notify_finish_verified(text,uuid,uuid,text,integer,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.notify_payload_scoped(text,uuid,uuid),dumich_connect.notify_finish_verified(text,uuid,uuid,text,integer,bigint) TO dumich_notify_worker;
ALTER FUNCTION dumich_connect.notify_payload_scoped(text,uuid,uuid) OWNER TO dumich_notify_internal;
ALTER FUNCTION dumich_connect.notify_finish_verified(text,uuid,uuid,text,integer,bigint) OWNER TO dumich_notify_internal;
DO $$ BEGIN
 IF NOT current_setting('app.restore_create')::boolean THEN
  REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_notify_internal;
 END IF;
 IF current_setting('app.restore_set')='disable' THEN
  GRANT dumich_notify_internal TO CURRENT_USER WITH SET FALSE;
 ELSIF current_setting('app.restore_set')='remove' THEN
  REVOKE dumich_notify_internal FROM CURRENT_USER;
 END IF;
END $$;
COMMIT;
