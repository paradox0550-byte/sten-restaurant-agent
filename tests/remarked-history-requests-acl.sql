-- Fixture only; no provider credentials or real data.
BEGIN;
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $$
DECLARE k uuid:='90000000-0000-4000-8000-000000000002'; d date:=(now() AT TIME ZONE 'Europe/Moscow')::date-2; result jsonb;
BEGIN
 PERFORM dumich_connect.manage('save',k,'{"revision":0,"objectId":"10000000-0000-4000-8000-000000000001","provider":"remarked","label":"Synthetic queue","externalId":"42","settings":{},"envelope":{"keyVersion":"v1","iv":"fixture","ciphertext":"fixture-private","tag":"fixture"}}');
 PERFORM dumich_connect.manage('check',k,'{"revision":1,"verified":true,"health":{}}');
 PERFORM dumich_connect.manage('resume',k,'{"revision":2}');
 PERFORM dumich_connect.manage('schedule',k,'{"revision":3,"enabled":true,"intervalMinutes":60}');
 result:=dumich_connect.history_request(k,4,d,d+1,'load');
 IF result->>'queued'<>'true' OR result#>>'{coverage,coveredDays}'<>'0' THEN RAISE EXCEPTION 'Missing queue result'; END IF;
 BEGIN PERFORM dumich_connect.history_request(k,4,d,d,'repair'); RAISE EXCEPTION 'Pending request replaced'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF has_table_privilege(current_user,'dumich_connect.marketing_history_requests','SELECT') THEN RAISE EXCEPTION 'Direct queue access'; END IF;
 PERFORM dumich_connect.history_write(k,4,d,d,'[]');
 result:=dumich_connect.history_request(k,4,d,d+1,'load');
 IF result#>>'{coverage,coveredDays}'<>'1' THEN RAISE EXCEPTION 'Incorrect progress'; END IF;
 PERFORM dumich_connect.history_write(k,4,d+1,d+1,'[]');
 result:=dumich_connect.history_request(k,4,d,d+1,'load');
 IF result->>'queued'<>'false' OR result#>>'{coverage,complete}'<>'true' THEN RAISE EXCEPTION 'Request not complete'; END IF;
 PERFORM set_config('app.tenant_id','tenant-b',true); PERFORM set_config('app.actor_id','bob',true);
 BEGIN PERFORM dumich_connect.history_request(k,4,d,d,'load'); RAISE EXCEPTION 'Cross tenant queue'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM dumich_connect.marketing_history_requests WHERE connection_id='90000000-0000-4000-8000-000000000002' AND status='complete') THEN RAISE EXCEPTION 'Queue completion not stored'; END IF;
END $$;
ROLLBACK;
