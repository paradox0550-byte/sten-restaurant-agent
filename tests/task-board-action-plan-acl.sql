BEGIN;
INSERT INTO public.dumrauf_auth_memberships VALUES ('plan-owner','plan','owner','active'),('plan-editor','plan','manager','active'),('other-owner','other','owner','active');
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','plan',true),set_config('app.actor_id','plan-owner',true);
SELECT dumich_tasks.create_board('00000000-0000-4000-8000-000000000035','Action Plan');
SELECT dumich_tasks.manage_member('00000000-0000-4000-8000-000000000035','plan-editor','add','editor');
DO $$
DECLARE b uuid:='00000000-0000-4000-8000-000000000035'; k uuid; result jsonb;
 p jsonb:='[{"sourceKey":"fixture:1","number":1,"zone":"Kitchen","observation":"Audit finding","response":"Reported fixed","criterion":"Check evidence","responsible":"Chef","dueDate":"2026-12-10","sourceStatus":"✅ Выполнена","externalRef":"","sourcePhoto":""}]';
BEGIN
 result:=dumich_tasks.import_action_plan(b,p);
 IF result<> '{"created":1,"skipped":0}'::jsonb THEN RAISE EXCEPTION 'Import count'; END IF;
 IF dumich_tasks.import_action_plan(b,p)<> '{"created":0,"skipped":1}'::jsonb THEN RAISE EXCEPTION 'Duplicate import'; END IF;
 SELECT task_id INTO k FROM dumich_tasks.tasks WHERE board_id=b AND status='review' AND audit_data->>'sourceStatus'='✅ Выполнена' AND due_at='2026-12-10 20:59:59+00'::timestamptz AND assignee_id IS NULL;
 IF k IS NULL THEN RAISE EXCEPTION 'Source status, deadline or assignee incorrect'; END IF;
 BEGIN PERFORM dumich_tasks.move_task(b,k,'done',0); RAISE EXCEPTION 'Bypassed acceptance'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('app.actor_id','plan-editor',true);
 BEGIN PERFORM dumich_tasks.accept_audit_task(b,k,0,'accept','checked'); RAISE EXCEPTION 'Editor accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM dumich_tasks.import_action_plan(b,p); RAISE EXCEPTION 'Editor imported'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('app.actor_id','plan-owner',true);
 BEGIN PERFORM dumich_tasks.accept_audit_task(b,k,0,'accept',''); RAISE EXCEPTION 'Empty evidence accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM dumich_tasks.accept_audit_task(b,k,0,'return','not fixed');
 PERFORM dumich_tasks.move_task(b,k,'review',1);
 PERFORM dumich_tasks.accept_audit_task(b,k,2,'accept','verified in inspection');
 IF NOT EXISTS(SELECT 1 FROM dumich_tasks.tasks WHERE task_id=k AND status='done' AND revision=3 AND audit_data->'acceptance'->>'decision'='accept') THEN RAISE EXCEPTION 'Acceptance not saved'; END IF;
 PERFORM set_config('app.tenant_id','other',true); PERFORM set_config('app.actor_id','other-owner',true);
 IF EXISTS(SELECT 1 FROM dumich_tasks.tasks WHERE task_id=k) THEN RAISE EXCEPTION 'Cross tenant read'; END IF;
 BEGIN PERFORM dumich_tasks.import_action_plan(b,p); RAISE EXCEPTION 'Cross tenant import'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_schema_privilege('dumich_board_acl','dumich_tasks','CREATE') OR has_table_privilege('dumich_app_dev','dumich_tasks.tasks','INSERT') THEN RAISE EXCEPTION 'Unexpected grant'; END IF;
END $$;
ROLLBACK;
