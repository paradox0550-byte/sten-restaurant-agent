BEGIN;
INSERT INTO public.dumrauf_auth_memberships VALUES ('o','a','owner','active'),('v','a','manager','active'),('x','a','manager','suspended');
INSERT INTO dumich_tasks.boards(tenant_id,board_id,title) VALUES ('a','00000000-0000-4000-8000-000000000001','A');
INSERT INTO dumich_tasks.members VALUES ('a','00000000-0000-4000-8000-000000000001','o',1,'owner'),('a','00000000-0000-4000-8000-000000000001','v',2,'viewer'),('a','00000000-0000-4000-8000-000000000001','x',3,'editor');
INSERT INTO dumich_tasks.tasks(tenant_id,board_id,task_id,title) VALUES ('a','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','Task');
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','a',true),set_config('app.actor_id','o',true);
DO $$ BEGIN
 IF dumich_tasks.move_task('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','done',0)<>1 THEN RAISE EXCEPTION 'Move failed'; END IF;
 PERFORM set_config('app.actor_id','v',true);
 BEGIN PERFORM dumich_tasks.move_task('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','new',1); RAISE EXCEPTION 'Viewer write allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('app.actor_id','x',true);
 IF EXISTS(SELECT 1 FROM dumich_tasks.boards) THEN RAISE EXCEPTION 'Suspended actor visible'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM public.dumrauf_runtime_audit)<>1 THEN RAISE EXCEPTION 'Audit missing'; END IF; END $$;
ROLLBACK;
