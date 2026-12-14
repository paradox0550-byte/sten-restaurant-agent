-- Dev only: history operations bound to an active scheduler claim.
BEGIN;
CREATE FUNCTION dumich_connect.worker_history(op text,k uuid,r bigint,claim uuid,s date,e date,records jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text; a text:=current_setting('app.actor_id',true);
BEGIN
 IF session_user<>'dumich_sync_exec_dev' OR claim IS NULL OR op IS NULL OR op NOT IN ('coverage','write') THEN RAISE EXCEPTION 'Worker history denied' USING ERRCODE='42501'; END IF;
 t:=dumich_connect.history_guard(k,r);
 PERFORM 1 FROM dumich_connect.schedules WHERE tenant_id=t AND connection_id=k AND actor_id=a AND enabled AND claim_id=claim AND claim_until>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Worker history claim denied' USING ERRCODE='42501'; END IF;
 IF op='coverage' THEN RETURN dumich_connect.history_coverage(k,r,s,e); END IF;
 PERFORM dumich_connect.history_write(k,r,s,e,records);
 RETURN 'null'::jsonb;
END $fn$;
REVOKE ALL ON FUNCTION dumich_connect.worker_history(text,uuid,bigint,uuid,date,date,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.worker_history(text,uuid,bigint,uuid,date,date,jsonb) TO dumich_sync_exec_dev;
ALTER FUNCTION dumich_connect.worker_history(text,uuid,bigint,uuid,date,date,jsonb) OWNER TO dumich_connect_runtime;
COMMIT;
