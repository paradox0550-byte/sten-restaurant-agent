BEGIN;
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $$ DECLARE o uuid:='10000000-0000-4000-8000-000000000001'; r jsonb;
BEGIN
 IF has_table_privilege(current_user,'dumich_business.chatgpt_access','SELECT') OR has_table_privilege(current_user,'dumich_business.chatgpt_access','INSERT') THEN RAISE EXCEPTION 'direct access'; END IF;
 IF dumich_business.chatgpt_permissions()<>'[]'::jsonb THEN RAISE EXCEPTION 'default must deny';END IF;
 BEGIN PERFORM dumich_business.require_task_write(o,false);RAISE EXCEPTION 'implicit write permission';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM dumich_business.chatgpt_set_access(o,ARRAY['tasks_write'],7);RAISE EXCEPTION 'write without task read accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 PERFORM dumich_business.chatgpt_set_access(o,ARRAY['tasks','tasks_write'],7);
 PERFORM dumich_business.require_task_write(o,false);
 BEGIN PERFORM dumich_business.require_task_write(o,true);RAISE EXCEPTION 'implicit calendar permission';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM dumich_business.chatgpt_set_access(o,ARRAY['finance','operations'],7);
 r:=dumich_business.chatgpt_permissions();
 IF jsonb_array_length(r)<>1 OR NOT (r->0->'sections' ? 'finance') OR (r->0->>'expiresAt')::timestamptz<=now() THEN RAISE EXCEPTION 'grant failed';END IF;
 BEGIN PERFORM dumich_business.chatgpt_set_access(o,ARRAY['unknown'],7);RAISE EXCEPTION 'unknown section accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM dumich_business.chatgpt_set_access(o,ARRAY['finance'],90);RAISE EXCEPTION 'invalid duration accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
END $$;
SELECT set_config('app.tenant_id','tenant-b',true),set_config('app.actor_id','bob',true);
DO $$ BEGIN
 IF dumich_business.chatgpt_permissions()<>'[]'::jsonb THEN RAISE EXCEPTION 'foreign grant leaked';END IF;
 BEGIN PERFORM dumich_business.chatgpt_set_access('10000000-0000-4000-8000-000000000001',ARRAY['finance'],7);RAISE EXCEPTION 'foreign grant accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','viewer',true);
DO $$ BEGIN
 BEGIN PERFORM dumich_business.chatgpt_permissions();RAISE EXCEPTION 'viewer access accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
SELECT set_config('app.actor_id','alice',true);
SELECT dumich_business.chatgpt_set_access('10000000-0000-4000-8000-000000000001',ARRAY[]::text[],1);
DO $$ BEGIN IF dumich_business.chatgpt_permissions()<>'[]'::jsonb THEN RAISE EXCEPTION 'revocation failed';END IF;END $$;
ROLLBACK;
