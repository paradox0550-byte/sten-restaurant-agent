-- Disposable fixture only, after migrations 013,016,021,022.
INSERT INTO public.dumrauf_auth_memberships VALUES ('alice','tenant-a','owner','active'),('bob','tenant-b','owner','active'),('viewer','tenant-a','viewer','active');
INSERT INTO dumich_org.organizations VALUES ('tenant-a','A'),('tenant-b','B');
INSERT INTO dumich_org.objects VALUES ('tenant-a','10000000-0000-4000-8000-000000000001','Restaurant A','restaurant','Europe/Moscow',true),('tenant-a','10000000-0000-4000-8000-000000000002','Restaurant A2','restaurant','Europe/Moscow',true),('tenant-b','20000000-0000-4000-8000-000000000001','Restaurant B','restaurant','Europe/Moscow',true);
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','alice',false);
DO $$ BEGIN
 IF has_table_privilege(current_user,'dumich_connect.credentials','SELECT') THEN RAISE EXCEPTION 'direct vault read'; END IF;
 IF has_function_privilege(current_user,'dumich_connect.due_connections()','EXECUTE') THEN RAISE EXCEPTION 'scheduler enumeration leaked'; END IF;
END $$;
SELECT dumich_connect.manage('save','30000000-0000-4000-8000-000000000001','{"revision":0,"objectId":"10000000-0000-4000-8000-000000000001","provider":"iiko","label":"A","externalId":"40000000-0000-4000-8000-000000000001","settings":{"currency":"RUB","taxBasis":"gross"},"envelope":{"keyVersion":"v1","iv":"fixture","ciphertext":"fixture-private","tag":"fixture"}}');
SELECT dumich_connect.manage('save','30000000-0000-4000-8000-000000000002','{"revision":0,"objectId":"10000000-0000-4000-8000-000000000002","provider":"iiko","label":"A2","externalId":"40000000-0000-4000-8000-000000000002","settings":{"currency":"RUB","taxBasis":"gross"},"envelope":{"keyVersion":"v1","iv":"fixture","ciphertext":"fixture-private","tag":"fixture"}}');
DO $$ DECLARE d jsonb; BEGIN
 d:=dumich_connect.manage('list',NULL,'{}');
 IF jsonb_array_length(d->'connections')<>2 OR d::text LIKE '%fixture-private%' THEN RAISE EXCEPTION 'invalid list isolation'; END IF;
 BEGIN
 PERFORM dumich_connect.manage('save','30000000-0000-4000-8000-000000000003','{"revision":0,"objectId":"20000000-0000-4000-8000-000000000001","provider":"iiko","label":"B","externalId":"x","settings":{},"envelope":{}}');
 RAISE EXCEPTION 'cross tenant save'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT dumich_connect.manage('check','30000000-0000-4000-8000-000000000001','{"revision":1,"verified":true,"health":{"permission":"sales_report_read"}}');
SELECT dumich_connect.manage('resume','30000000-0000-4000-8000-000000000001','{"revision":2}');
SELECT dumich_connect.manage('schedule','30000000-0000-4000-8000-000000000001','{"revision":3,"enabled":true,"intervalMinutes":1440}');
DO $$ DECLARE d jsonb; BEGIN
 d:=dumich_connect.manage('claim','30000000-0000-4000-8000-000000000001','{"revision":4,"claimId":"50000000-0000-4000-8000-000000000001"}');
 IF d IS NULL THEN RAISE EXCEPTION 'claim missing'; END IF;
 d:=dumich_connect.manage('claim','30000000-0000-4000-8000-000000000001','{"revision":4,"claimId":"50000000-0000-4000-8000-000000000002"}');
 IF d IS NOT NULL THEN RAISE EXCEPTION 'double claim'; END IF;
END $$;
SELECT dumich_connect.manage('sync','30000000-0000-4000-8000-000000000001','{"revision":4,"claimId":"50000000-0000-4000-8000-000000000001","start":"2026-12-11","end":"2026-12-11","report":{"revenue":100}}');
DO $$ BEGIN
 IF dumich_connect.manage('snapshot','30000000-0000-4000-8000-000000000001','{}')#>>'{report,revenue}' IS DISTINCT FROM '100' THEN RAISE EXCEPTION 'snapshot missing'; END IF;
END $$;
SELECT dumich_connect.manage('disconnect','30000000-0000-4000-8000-000000000001','{"revision":4}');
DO $$ BEGIN
 BEGIN PERFORM dumich_connect.manage('resolve','30000000-0000-4000-8000-000000000001','{"purpose":"sync"}'); RAISE EXCEPTION 'disconnected key accessible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('app.tenant_id','tenant-b',false),set_config('app.actor_id','bob',false);
DO $$ BEGIN
 IF jsonb_array_length(dumich_connect.manage('list',NULL,'{}')->'connections')<>0 THEN RAISE EXCEPTION 'cross tenant list'; END IF;
 BEGIN PERFORM dumich_connect.manage('resolve','30000000-0000-4000-8000-000000000002','{"purpose":"check"}'); RAISE EXCEPTION 'cross tenant resolve'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','viewer',false);
DO $$ BEGIN
 BEGIN PERFORM dumich_connect.manage('list',NULL,'{}'); RAISE EXCEPTION 'viewer access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE dumich_connect_scheduler;
SELECT * FROM dumich_connect.due_connections();
DO $$ BEGIN
 IF has_table_privilege(current_user,'dumich_connect.credentials','SELECT') OR has_function_privilege(current_user,'dumich_connect.manage(text,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'scheduler vault access'; END IF;
END $$;
RESET ROLE;
