BEGIN;
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $$ DECLARE o uuid:='10000000-0000-4000-8000-000000000001'; r jsonb; b uuid:=gen_random_uuid(); b2 uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); kc uuid:=gen_random_uuid(); day date:='2026-12-17'; cal jsonb:=jsonb_build_object('eventKey',repeat('a',64),'from','2026-12-17T11:00:00+03:00','to','2026-12-17T12:00:00+03:00');
BEGIN
 IF has_table_privilege(current_user,'dumich_business.chatgpt_access','SELECT') OR has_table_privilege(current_user,'dumich_business.chatgpt_access','INSERT') THEN RAISE EXCEPTION 'direct access'; END IF;
 IF dumich_business.chatgpt_permissions()<>'[]'::jsonb THEN RAISE EXCEPTION 'default must deny';END IF;
 BEGIN PERFORM dumich_business.require_task_write(o,false);RAISE EXCEPTION 'implicit write permission';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM dumich_business.chatgpt_set_access(o,ARRAY['tasks_write'],7);RAISE EXCEPTION 'write without task read accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 PERFORM dumich_business.chatgpt_set_access(o,ARRAY['tasks','tasks_write'],7);
 PERFORM dumich_business.require_task_write(o,false);
 BEGIN PERFORM dumich_business.require_task_write(o,true);RAISE EXCEPTION 'implicit calendar permission';EXCEPTION WHEN insufficient_privilege THEN NULL;END;

 PERFORM dumich_tasks.create_board(b,'MCP write fixture');
 PERFORM dumich_tasks.edit_board_item(b,NULL,NULL,NULL,o,'link');
 PERFORM dumich_tasks.create_board(b2,'MCP second fixture');
 PERFORM dumich_tasks.edit_board_item(b2,NULL,NULL,NULL,o,'link');
 r:=dumich_tasks.mcp_write_task(o,b,'create',k,NULL,'decision.'||repeat('e',64),'Menu',day,'13:00','Checked','normal','alice',NULL);
 IF r->>'status'<>'created' THEN RAISE EXCEPTION 'create failed: %',r;END IF;
 IF (SELECT (due_at AT TIME ZONE 'Europe/Moscow')::time FROM dumich_tasks.tasks WHERE task_id=k) IS DISTINCT FROM '13:00'::time THEN RAISE EXCEPTION 'exact task time failed';END IF;
 r:=dumich_tasks.mcp_write_task(o,b,'create',gen_random_uuid(),NULL,'decision.'||repeat('e',64),'Menu',day,'13:00','Checked','normal','alice',NULL);
 IF r->>'status'<>'unchanged' OR (r->>'taskId')::uuid<>k THEN RAISE EXCEPTION 'create idempotency';END IF;
 IF dumich_tasks.mcp_write_task(o,b,'update',k,0,NULL,'New menu',day,'14:00','Checked','high',NULL,NULL)->>'status'<>'updated' THEN RAISE EXCEPTION 'update failed';END IF;
 IF dumich_tasks.mcp_write_task(o,b,'update',k,0,NULL,'Stale menu',day,'15:00','Checked','normal',NULL,NULL)->>'status'<>'conflict' THEN RAISE EXCEPTION 'stale revision accepted';END IF;
 PERFORM dumich_business.chatgpt_set_access(o,ARRAY['tasks','tasks_write','integrations','calendar_sync'],7);
 IF dumich_tasks.mcp_write_task(o,b,'calendar',kc,NULL,'decision.'||repeat('f',64),'Calendar event',day,'12:00','Checked','normal','alice',cal)->>'status'<>'created' THEN RAISE EXCEPTION 'calendar create failed';END IF;
 IF dumich_tasks.mcp_write_task(o,b,'calendar',gen_random_uuid(),NULL,'decision.'||repeat('f',64),'Calendar event',day,'12:00','Checked','normal','alice',cal)->>'status'<>'unchanged' THEN RAISE EXCEPTION 'calendar duplicate';END IF;
 IF dumich_tasks.mcp_write_task(o,b2,'calendar',gen_random_uuid(),NULL,'decision.'||repeat('f',64),'Calendar event',day,'12:00','Checked','normal','alice',cal)->>'status'<>'conflict' THEN RAISE EXCEPTION 'calendar cross-board duplicate';END IF;
 IF dumich_tasks.mcp_write_task(o,b,'calendar',gen_random_uuid(),NULL,'decision.'||repeat('f',64),'Calendar revised',day,'13:00','Checked','normal','alice',cal)->>'status'<>'updated' THEN RAISE EXCEPTION 'calendar update failed';END IF;
 IF dumich_tasks.mcp_write_task(o,b,'update',kc,1,NULL,'Edited manually',day,'14:00','Checked','normal',NULL,NULL)->>'status'<>'updated' THEN RAISE EXCEPTION 'manual calendar task update failed';END IF;
 IF dumich_tasks.mcp_write_task(o,b,'calendar',gen_random_uuid(),NULL,'decision.'||repeat('f',64),'Calendar changed again',day,'15:00','Checked','normal','alice',cal)->>'status'<>'conflict' THEN RAISE EXCEPTION 'calendar overwrote manual update';END IF;
 PERFORM dumich_business.chatgpt_set_access(o,ARRAY['finance','operations'],7);
 BEGIN PERFORM dumich_tasks.mcp_write_task(o,b,'update',k,1,NULL,'No grant',day,'15:00','Checked','normal',NULL,NULL);RAISE EXCEPTION 'revoked write accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;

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
