BEGIN;
INSERT INTO public.dumrauf_auth_memberships SELECT 'u'||s,'a','manager','active' FROM generate_series(1,6) s;
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','a',true),set_config('app.actor_id','u1',true);
SELECT dumich_tasks.create_board('00000000-0000-4000-8000-000000000001','Board');
DO $$ DECLARE b uuid:='00000000-0000-4000-8000-000000000001'; BEGIN
 FOR i IN 2..5 LOOP PERFORM dumich_tasks.manage_member(b,'u'||i,'add','editor'); END LOOP;
 BEGIN PERFORM dumich_tasks.manage_member(b,'u6','add','viewer'); RAISE EXCEPTION 'Sixth member allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('app.actor_id','u2',true);
 BEGIN PERFORM dumich_tasks.manage_member(b,'u3','change','remove'); RAISE EXCEPTION 'Editor managed member'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('app.actor_id','u1',true);
 PERFORM dumich_tasks.manage_member(b,'u2','change','viewer');
 PERFORM dumich_tasks.manage_member(b,'u2','change','remove');
 PERFORM dumich_tasks.manage_member(b,'u6','add','viewer');
 IF (SELECT count(*) FROM dumich_tasks.members)<>5 THEN RAISE EXCEPTION 'Wrong member count'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM public.dumrauf_runtime_audit)<>8 THEN RAISE EXCEPTION 'Audit missing'; END IF; END $$;
ROLLBACK;
