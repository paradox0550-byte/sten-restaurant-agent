-- Disposable fixture after connect-runtime-acl.sql and migrations 008–023, 036.
INSERT INTO dumich_tasks.boards(tenant_id,board_id,title,object_id) VALUES
 ('tenant-a','60000000-0000-4000-8000-000000000001','A board','10000000-0000-4000-8000-000000000001'),
 ('tenant-a','60000000-0000-4000-8000-000000000002','A2 board','10000000-0000-4000-8000-000000000002');
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','alice',false);
SELECT dumich_connect.manage('save','70000000-0000-4000-8000-000000000001','{"revision":0,"objectId":"10000000-0000-4000-8000-000000000001","provider":"telegram","label":"A bot","externalId":"-123","settings":{},"envelope":{"keyVersion":"v1","iv":"fixture","ciphertext":"fixture-private","tag":"fixture"}}');
SELECT dumich_connect.manage('check','70000000-0000-4000-8000-000000000001','{"revision":1,"verified":true,"health":{"permission":"bot_chat_membership"}}');
SELECT dumich_connect.manage('resume','70000000-0000-4000-8000-000000000001','{"revision":2}');
DO $$ BEGIN
 BEGIN PERFORM dumich_connect.bind_telegram('70000000-0000-4000-8000-000000000001',3,'12345',repeat('a',64),'reserve',NULL);RAISE EXCEPTION 'missing notice accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
SELECT dumich_telegram.configure_chat('-123',true,true);
SELECT dumich_connect.guard_telegram_admin('-123','60000000-0000-4000-8000-000000000001',NULL,false);
DO $$ BEGIN
 BEGIN PERFORM dumich_connect.guard_telegram_admin('-123','60000000-0000-4000-8000-000000000002',NULL,false);RAISE EXCEPTION 'wrong restaurant board';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
SELECT dumich_connect.bind_telegram('70000000-0000-4000-8000-000000000001',3,'12345',repeat('a',64),'reserve',NULL);
SELECT dumich_connect.bind_telegram('70000000-0000-4000-8000-000000000001',3,'12345',repeat('a',64),'active',NULL);
DO $$ BEGIN
 IF dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('b',64),'-123','1','1','kitchen','normal') THEN RAISE EXCEPTION 'wrong secret accepted';END IF;
 IF dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-999','1','1','kitchen','normal') THEN RAISE EXCEPTION 'wrong chat accepted';END IF;
 IF NOT dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','1','1','kitchen','normal') THEN RAISE EXCEPTION 'valid webhook rejected';END IF;
 IF NOT dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','1','1','kitchen','normal') THEN RAISE EXCEPTION 'duplicate not acknowledged';END IF;
 IF has_table_privilege(current_user,'dumich_connect.telegram_webhooks','SELECT') THEN RAISE EXCEPTION 'webhook secret digest exposed';END IF;
END $$;
-- A clean recheck preserves a current webhook, but a pause still revokes it.
BEGIN;
SELECT dumich_connect.manage('check','70000000-0000-4000-8000-000000000001','{"revision":3,"verified":true,"health":{"permission":"bot_chat_membership","authorization":"accepted","mapping":"chat_membership_confirmed"}}');
DO $$ BEGIN
 IF NOT dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','2','2','kitchen','normal') THEN RAISE EXCEPTION 'valid webhook lost on recheck';END IF;
 IF dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('b',64),'-123','3','3','kitchen','normal') THEN RAISE EXCEPTION 'wrong secret after recheck';END IF;
END $$;
SELECT dumich_connect.manage('check','70000000-0000-4000-8000-000000000001','{"revision":4,"verified":false,"health":{},"errorCode":"AUTH_DENIED"}');
DO $$ BEGIN
 IF dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','4','4','kitchen','normal') THEN RAISE EXCEPTION 'failed recheck accepted';END IF;
END $$;
ROLLBACK;
-- Explicit board delivery: same object, verified recipient, duplicate-safe queue; no external send.
BEGIN;
RESET ROLE;
INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES('tenant-a','60000000-0000-4000-8000-000000000001','alice',1,'owner');
INSERT INTO dumich_tasks.tasks(tenant_id,board_id,task_id,title,assignee_id,due_at) VALUES('tenant-a','60000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000099','Delivery fixture','alice',now()+interval '1 day');
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','alice',false);
DO $fn$ BEGIN
 IF jsonb_array_length(dumich_connect.board_delivery_status('60000000-0000-4000-8000-000000000001')->'routes')<>1 THEN RAISE EXCEPTION 'route missing'; END IF;
 BEGIN PERFORM dumich_connect.enqueue_board_delivery('60000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000099','70000000-0000-4000-8000-000000000001','-123',3);RAISE EXCEPTION 'recipient consent bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM dumich_connect.board_delivery_status('60000000-0000-4000-8000-000000000002');RAISE EXCEPTION 'board access bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF has_table_privilege(current_user,'dumich_connect.telegram_task_dispatch','INSERT') THEN RAISE EXCEPTION 'direct queue write'; END IF;
END $fn$;
RESET ROLE;
INSERT INTO dumich_connect.notify_recipients(tenant_id,connection_id,actor_id,chat_id,bot_id,opted_in) VALUES('tenant-a','70000000-0000-4000-8000-000000000001','alice','12345','12345',true);
SET ROLE dumich_app_dev;
DO $fn$ BEGIN
 BEGIN PERFORM dumich_connect.enqueue_board_delivery('60000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000099','70000000-0000-4000-8000-000000000001','-999',3);RAISE EXCEPTION 'wrong route accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF dumich_connect.enqueue_board_delivery('60000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000099','70000000-0000-4000-8000-000000000001','-123',3)<>'pending' THEN RAISE EXCEPTION 'queue not created'; END IF;
 IF dumich_connect.enqueue_board_delivery('60000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000099','70000000-0000-4000-8000-000000000001','-123',3)<>'pending' THEN RAISE EXCEPTION 'queue not idempotent'; END IF;
 IF jsonb_array_length(dumich_connect.board_delivery_status('60000000-0000-4000-8000-000000000001')->'deliveries')<>1 THEN RAISE EXCEPTION 'duplicate queue'; END IF;
END $fn$;
ROLLBACK;
SELECT dumich_connect.manage('pause','70000000-0000-4000-8000-000000000001','{"revision":3}');
DO $$ BEGIN
 IF dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','2','2','kitchen','normal') THEN RAISE EXCEPTION 'paused webhook accepted';END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM dumich_telegram.inbox WHERE tenant_id='tenant-a' AND chat_id='-123')<>1 THEN RAISE EXCEPTION 'inbox deduplication failed';END IF;
END $$;
