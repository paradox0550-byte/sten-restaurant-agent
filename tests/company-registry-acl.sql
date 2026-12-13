-- Disposable CI fixture; no business records.
BEGIN;
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
SELECT dumich_org.save_company('81000000-0000-4000-8000-000000000001','Fixture company A',true);
SELECT dumich_org.assign_company('10000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001');
DO $$ BEGIN
 IF (SELECT count(*) FROM dumich_org.companies)<>1 OR NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE company_id='81000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'company assignment missing'; END IF;
 IF has_table_privilege(current_user,'dumich_org.companies','INSERT') THEN RAISE EXCEPTION 'direct company write'; END IF;
END $$;
SELECT set_config('app.tenant_id','tenant-b',true),set_config('app.actor_id','bob',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM dumich_org.companies) THEN RAISE EXCEPTION 'company cross tenant read'; END IF;
 BEGIN PERFORM dumich_org.assign_company('20000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'foreign company accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','viewer',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM dumich_org.companies) THEN RAISE EXCEPTION 'viewer read';END IF;
 BEGIN PERFORM dumich_org.save_company(gen_random_uuid(),'Denied',true); RAISE EXCEPTION 'viewer created company'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
