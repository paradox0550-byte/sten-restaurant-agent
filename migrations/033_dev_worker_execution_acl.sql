-- Dev only; run through the authorized migration owner procedure.
-- Login passwords are provisioned separately into the Neon function secret store.
BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE FUNCTION dumich_connect.worker_manage(op text,k uuid,b jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); r dumich_connect.connections%ROWTYPE; scheduled boolean; dispatching boolean;
BEGIN
 IF session_user<>'dumich_sync_exec_dev' OR t IS NULL OR a IS NULL OR k IS NULL
 OR op IS NULL OR op NOT IN ('resolve','claim','sync') OR jsonb_typeof(b) IS DISTINCT FROM 'object'
 OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin'))
 THEN RAISE EXCEPTION 'Worker access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM dumich_connect.connections WHERE tenant_id=t AND connection_id=k AND enabled AND state='verified';
 IF NOT FOUND THEN RAISE EXCEPTION 'Worker connection unavailable' USING ERRCODE='42501';END IF;
 scheduled:=r.provider IN ('iiko','remarked') AND EXISTS(SELECT 1 FROM dumich_connect.schedules s WHERE s.tenant_id=t AND s.connection_id=k AND s.actor_id=a AND s.enabled AND (s.next_at<=now() OR s.claim_until>now()));
 dispatching:=r.provider='telegram' AND EXISTS(SELECT 1 FROM dumich_connect.telegram_task_dispatch q WHERE q.tenant_id=t AND q.connection_id=k AND q.connection_revision=r.revision AND q.approved_by=a AND q.state='sending' AND q.claimed_at>now()-interval '2 minutes');
 IF op='resolve' THEN
  IF b IS DISTINCT FROM '{"purpose":"sync"}'::jsonb OR NOT (scheduled OR dispatching) THEN RAISE EXCEPTION 'Worker resolve denied' USING ERRCODE='42501';END IF;
 ELSIF NOT scheduled THEN RAISE EXCEPTION 'Worker schedule denied' USING ERRCODE='42501';
 END IF;
 RETURN dumich_connect.manage(op,k,b);
END $fn$;
ALTER FUNCTION dumich_connect.worker_manage(text,uuid,jsonb) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.worker_manage(text,uuid,jsonb) FROM PUBLIC;
COMMIT;
