-- Disposable synthetic PostgreSQL fixture. Never run on a live tenant.
BEGIN;
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $$ DECLARE k uuid:='91000000-0000-4000-8000-000000000001';o uuid:='10000000-0000-4000-8000-000000000001';r jsonb;
BEGIN
 IF has_table_privilege(current_user,'dumich_business.records','SELECT') OR has_table_privilege(current_user,'dumich_business.records','INSERT') THEN RAISE EXCEPTION 'raw record access';END IF;
 IF dumich_business.save_record(k,'operations',o,'Fixture',DATE '2026-12-13','open','{}',0)<>1 THEN RAISE EXCEPTION 'create failed';END IF;
 r:=dumich_business.list_records('operations',o,DATE '2026-12-01',DATE '2026-12-31');
 IF (r->>'total')::int<>1 OR r->'records'->0->>'title'<>'Fixture' THEN RAISE EXCEPTION 'list failed';END IF;
 IF dumich_business.save_record(k,'operations',o,'Updated',DATE '2026-12-13','done','{}',1)<>2 THEN RAISE EXCEPTION 'revision failed';END IF;
 BEGIN PERFORM dumich_business.save_record(k,'operations',o,'Stale',DATE '2026-12-13','open','{}',1);RAISE EXCEPTION 'stale write accepted';EXCEPTION WHEN serialization_failure THEN NULL;END;
END $$;
SELECT set_config('app.tenant_id','tenant-b',true),set_config('app.actor_id','bob',true);
DO $$ BEGIN
 IF (dumich_business.list_records('operations',NULL,DATE '2026-12-01',DATE '2026-12-31')->>'total')::int<>0 THEN RAISE EXCEPTION 'foreign record exposed';END IF;
 BEGIN PERFORM dumich_business.list_records('operations','10000000-0000-4000-8000-000000000001',DATE '2026-12-01',DATE '2026-12-31');RAISE EXCEPTION 'foreign object accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM dumich_business.save_record(gen_random_uuid(),'operations','10000000-0000-4000-8000-000000000001','Denied',DATE '2026-12-13','open','{}',0);RAISE EXCEPTION 'foreign write accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','viewer',true);
DO $$ BEGIN
 BEGIN PERFORM dumich_business.list_records('operations',NULL,DATE '2026-12-01',DATE '2026-12-31');RAISE EXCEPTION 'viewer read accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
ROLLBACK;
