-- Disposable fixture only, after migration 024 and previous connection tests.
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','alice',false);
DO $$ BEGIN
 IF has_table_privilege(current_user,'dumich_connect.google_attempts','SELECT') THEN RAISE EXCEPTION 'attempt table exposed'; END IF;
END $$;
SELECT dumich_connect.google_flow('begin',repeat('a',64),'{"objectId":"10000000-0000-4000-8000-000000000001","provider":"gmail","attemptId":"80000000-0000-4000-8000-000000000001","envelope":{"keyVersion":"v1","ciphertext":"fixture-verifier"}}');
SELECT set_config('app.tenant_id','tenant-b',false),set_config('app.actor_id','bob',false);
DO $$ BEGIN
 BEGIN PERFORM dumich_connect.google_flow('consume',repeat('a',64),'{}');RAISE EXCEPTION 'cross tenant flow';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','viewer',false);
DO $$ BEGIN
 BEGIN PERFORM dumich_connect.google_flow('consume',repeat('a',64),'{}');RAISE EXCEPTION 'viewer flow';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
SELECT set_config('app.actor_id','alice',false);
DO $$ DECLARE q jsonb; BEGIN
 q:=dumich_connect.google_flow('consume',repeat('a',64),'{}');
 IF q->>'provider'<>'gmail' OR q#>>'{envelope,ciphertext}'<>'fixture-verifier' THEN RAISE EXCEPTION 'bad flow';END IF;
 BEGIN PERFORM dumich_connect.google_flow('consume',repeat('a',64),'{}');RAISE EXCEPTION 'state replay';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM dumich_connect.google_flow('complete',repeat('a',64),'{"subject":"google-subject-1","health":{"permission":"gmail_metadata_read"},"envelope":{"keyVersion":"v1","iv":"fixture","ciphertext":"fixture-refresh-private","tag":"fixture"}}');
 q:=dumich_connect.manage('list',NULL,'{}');
 IF q::text LIKE '%fixture-refresh-private%' OR q::text LIKE '%fixture-verifier%' THEN RAISE EXCEPTION 'secret in public list';END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(q->'connections') c WHERE c->>'provider'='gmail' AND c->>'state'='verified' AND c->>'enabled'='true') THEN RAISE EXCEPTION 'grant not enabled';END IF;
 BEGIN PERFORM dumich_connect.google_flow('complete',repeat('a',64),'{}');RAISE EXCEPTION 'completion replay';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
DO $$ DECLARE k uuid; q jsonb; BEGIN
 q:=dumich_connect.manage('list',NULL,'{}');
 SELECT (c->>'connection_id')::uuid INTO k FROM jsonb_array_elements(q->'connections') c WHERE c->>'provider'='gmail';
 PERFORM dumich_connect.google_check(k,'{"revision":3,"verified":true,"health":{"permission":"gmail_metadata_read"},"envelope":{"keyVersion":"v1","iv":"fixture","ciphertext":"rotated","tag":"fixture"}}');
 BEGIN PERFORM dumich_connect.google_check(k,'{"revision":3,"verified":true,"health":{}}');RAISE EXCEPTION 'stale revision';EXCEPTION WHEN serialization_failure THEN NULL;END;
 PERFORM dumich_connect.manage('disconnect',k,'{"revision":4}');
 BEGIN PERFORM dumich_connect.manage('resolve',k,'{"purpose":"check"}');RAISE EXCEPTION 'disconnected grant';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
