-- Run after 025 and prior connection fixture; bot A was paused by prior test.
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','alice',false);
SELECT dumich_connect.manage('resume','70000000-0000-4000-8000-000000000001','{"revision":4}');
SELECT dumich_connect.bind_telegram('70000000-0000-4000-8000-000000000001',5,'12345',repeat('a',64),'reserve',NULL);
SELECT dumich_connect.bind_telegram('70000000-0000-4000-8000-000000000001',5,'12345',repeat('a',64),'active',NULL);
SELECT dumich_connect.notify_admin('enroll','70000000-0000-4000-8000-000000000001',jsonb_build_object('digest',repeat('c',64)));
DO $$ BEGIN
 IF dumich_connect.notify_private('70000000-0000-4000-8000-000000000001',repeat('b',64),'111',repeat('c',64),'start') THEN RAISE EXCEPTION 'wrong secret';END IF;
 IF NOT dumich_connect.notify_private('70000000-0000-4000-8000-000000000001',repeat('a',64),'111',repeat('c',64),'start') THEN RAISE EXCEPTION 'opt-in failed';END IF;
 IF dumich_connect.notify_private('70000000-0000-4000-8000-000000000001',repeat('a',64),'222',repeat('c',64),'start') THEN RAISE EXCEPTION 'replay';END IF;
 IF has_table_privilege(current_user,'dumich_connect.notify_recipients','SELECT') OR has_function_privilege(current_user,'dumich_connect.notify_claim()','EXECUTE') THEN RAISE EXCEPTION 'app worker data exposed';END IF;
END $$;
SELECT dumich_connect.notify_admin('configure','70000000-0000-4000-8000-000000000001','{"directorId":"alice","enabled":true,"reportTime":"00:00","reminderMinutes":15,"escalationMinutes":60,"revision":0}');
SELECT set_config('app.tenant_id','tenant-b',false),set_config('app.actor_id','bob',false);
DO $$ BEGIN
 IF jsonb_array_length(dumich_connect.notify_admin('list',NULL,'{}')->'connections')<>0 THEN RAISE EXCEPTION 'cross tenant list';END IF;
 BEGIN PERFORM dumich_connect.notify_admin('enroll','70000000-0000-4000-8000-000000000001',jsonb_build_object('digest',repeat('d',64)));RAISE EXCEPTION 'cross tenant enroll';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES('tenant-a','60000000-0000-4000-8000-000000000001','alice',1,'owner');
INSERT INTO dumich_tasks.tasks(tenant_id,board_id,task_id,title,assignee_id,due_at) VALUES('tenant-a','60000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000001','private title fixture','alice',now()+interval '5 minutes');
SET ROLE dumich_notify_worker;
DO $$ DECLARE q jsonb; p jsonb; n integer; BEGIN
 IF has_table_privilege(current_user,'dumich_connect.credentials','SELECT') OR has_table_privilege(current_user,'dumich_connect.notify_queue','SELECT') THEN RAISE EXCEPTION 'worker direct read';END IF;
 n:=dumich_connect.notify_plan();IF n<>3 THEN RAISE EXCEPTION 'expected assignment/reminder/report, got %',n;END IF;
 IF dumich_connect.notify_plan()<>0 THEN RAISE EXCEPTION 'duplicate plan';END IF;
 q:=dumich_connect.notify_claim();IF q IS NULL THEN RAISE EXCEPTION 'claim missing';END IF;
 p:=dumich_connect.notify_payload(q->>'tenantId',(q->>'id')::uuid,(q->>'claimId')::uuid);
 IF p IS NULL OR p->>'chatId'<>'111' OR p->>'botId'<>'12345' OR p::text LIKE '%private title fixture%' THEN RAISE EXCEPTION 'invalid scoped payload';END IF;
 IF dumich_connect.notify_payload(q->>'tenantId',(q->>'id')::uuid,gen_random_uuid()) IS NOT NULL THEN RAISE EXCEPTION 'bad lease';END IF;
 IF NOT dumich_connect.notify_finish(q->>'tenantId',(q->>'id')::uuid,(q->>'claimId')::uuid,'sent',60) THEN RAISE EXCEPTION 'finish failed';END IF;
 IF dumich_connect.notify_finish(q->>'tenantId',(q->>'id')::uuid,(q->>'claimId')::uuid,'sent',60) THEN RAISE EXCEPTION 'finish replay';END IF;
END $$;
RESET ROLE;
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','alice',false);
SELECT dumich_connect.notify_admin('stop','70000000-0000-4000-8000-000000000001','{}');
RESET ROLE;
SET ROLE dumich_notify_worker;
DO $$ DECLARE q jsonb; BEGIN
 q:=dumich_connect.notify_claim();
 IF q IS NULL OR dumich_connect.notify_payload(q->>'tenantId',(q->>'id')::uuid,(q->>'claimId')::uuid) IS NOT NULL THEN RAISE EXCEPTION 'revocation not enforced';END IF;
 PERFORM dumich_connect.notify_finish(q->>'tenantId',(q->>'id')::uuid,(q->>'claimId')::uuid,'cancelled',60);
END $$;
RESET ROLE;
