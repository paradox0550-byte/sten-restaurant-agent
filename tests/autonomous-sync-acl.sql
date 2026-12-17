-- Disposable PostgreSQL fixture after connect-runtime-acl and connect-telegram-acl.
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','alice',false);
SELECT dumich_connect.manage('check','30000000-0000-4000-8000-000000000002','{"revision":1,"verified":true,"health":{}}');
SELECT dumich_connect.manage('resume','30000000-0000-4000-8000-000000000002','{"revision":2}');
SELECT dumich_connect.manage('schedule','30000000-0000-4000-8000-000000000002','{"revision":3,"enabled":true,"intervalMinutes":1440}');
DO $$ BEGIN
 IF has_function_privilege(current_user,'dumich_connect.engine_lease(text,uuid,text,jsonb)','EXECUTE') OR has_table_privilege(current_user,'dumich_connect.health_observations','SELECT') THEN RAISE EXCEPTION 'app direct worker access';END IF;
END $$;
RESET ROLE;
SET ROLE dumich_engine_worker;
DO $$ DECLARE k uuid:=gen_random_uuid();other uuid:=gen_random_uuid();r record;BEGIN
 IF NOT dumich_connect.engine_lease('acquire',k,NULL,'{}') OR dumich_connect.engine_lease('acquire',other,NULL,'{}') THEN RAISE EXCEPTION 'lease failure';END IF;
 IF has_table_privilege(current_user,'dumich_connect.credentials','SELECT') THEN RAISE EXCEPTION 'worker direct secret read';END IF;
 SELECT * INTO r FROM dumich_connect.engine_health_due(k,true,false,false,false);
 IF r.connection_id IS DISTINCT FROM '30000000-0000-4000-8000-000000000002'::uuid OR r.actor_id IS DISTINCT FROM 'alice' THEN RAISE EXCEPTION 'health scope failure';END IF;
 IF dumich_connect.engine_health_finish(other,r.tenant_id,r.connection_id,r.revision,r.actor_id,'healthy',NULL) THEN RAISE EXCEPTION 'stale lease accepted';END IF;
 IF NOT dumich_connect.engine_health_finish(k,r.tenant_id,r.connection_id,r.revision,r.actor_id,'error','AUTH_DENIED') THEN RAISE EXCEPTION 'observation missing';END IF;
 IF EXISTS(SELECT 1 FROM dumich_connect.engine_health_due(k,true,false,false,false)) THEN RAISE EXCEPTION 'backoff ignored';END IF;
 IF NOT dumich_connect.engine_lease('finish',k,'success','{}') THEN RAISE EXCEPTION 'finish failed';END IF;
END $$;
RESET ROLE;
SET ROLE dumich_connect_scheduler;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM dumich_connect.due_connections_v2(false,true,1)) THEN RAISE EXCEPTION 'disabled provider selected';END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_connect.due_connections_v2(true,false,1)) THEN RAISE EXCEPTION 'enabled provider missing';END IF;
END $$;
RESET ROLE;
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','alice',false);
DO $$ DECLARE d jsonb;BEGIN
 d:=dumich_connect.engine_status();
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d->'connections') j WHERE j#>>'{observation,error_code}'='AUTH_DENIED' AND j->>'connectionState'='verified') THEN RAISE EXCEPTION 'observation missing or configuration mutated';END IF;
 IF d::text LIKE '%fixture-private%' THEN RAISE EXCEPTION 'secret leaked';END IF;
END $$;
SELECT set_config('app.tenant_id','tenant-b',false),set_config('app.actor_id','bob',false);
DO $$ BEGIN
 IF jsonb_array_length(dumich_connect.engine_status()->'connections')<>0 THEN RAISE EXCEPTION 'cross tenant leak';END IF;
END $$;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','viewer',false);
DO $$ BEGIN
 BEGIN PERFORM dumich_connect.engine_status();RAISE EXCEPTION 'viewer access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
