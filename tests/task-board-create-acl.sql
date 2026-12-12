BEGIN;
INSERT INTO public.dumrauf_auth_memberships VALUES ('o','a','owner','active'),('v','a','viewer','active');
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','a',true),set_config('app.actor_id','o',true);
SELECT dumich_tasks.create_board('00000000-0000-4000-8000-000000000001','Board');
SELECT dumich_tasks.create_task('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','Task',NULL);
DO $$ BEGIN
 IF (SELECT count(*) FROM dumich_tasks.tasks)<>1 THEN RAISE EXCEPTION 'Task missing'; END IF;
 PERFORM set_config('app.actor_id','v',true);
 BEGIN PERFORM dumich_tasks.create_board('00000000-0000-4000-8000-000000000003','Denied'); RAISE EXCEPTION 'Viewer create allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM public.dumrauf_runtime_audit)<>2 THEN RAISE EXCEPTION 'Audit missing'; END IF; END $$;
ROLLBACK;
