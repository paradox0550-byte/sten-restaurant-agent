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
-- Ordinary activity changes only the group high-water mark; no issue row.
DO $$ DECLARE f jsonb; old_at text; BEGIN
 f:=dumich_connect.connection_facts()->'70000000-0000-4000-8000-000000000001'->'telegram';
 IF f->>'lastIncomingAt' IS NULL OR f->>'lastIssueAt' IS NULL THEN RAISE EXCEPTION 'missing activity'; END IF;
 old_at:=f->>'lastIssueAt';
 IF NOT dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','10','10',NULL,NULL) THEN RAISE EXCEPTION 'ordinary group rejected'; END IF;
 f:=dumich_connect.connection_facts()->'70000000-0000-4000-8000-000000000001'->'telegram';
 IF f->>'lastIssueAt' IS DISTINCT FROM old_at OR f->>'lastIncomingAt' IS NULL OR jsonb_array_length(f->'groupActivity')<>1 THEN RAISE EXCEPTION 'ordinary changed issue or missing group'; END IF;
 old_at:=f->>'lastIncomingAt';
 PERFORM dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','10','10',NULL,NULL);
 IF dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('b',64),'-123','11','11',NULL,NULL) OR dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-999','11','11',NULL,NULL) THEN RAISE EXCEPTION 'unauthorized activity accepted'; END IF;
 IF (dumich_connect.connection_facts()->'70000000-0000-4000-8000-000000000001'->'telegram'->>'lastIncomingAt') IS DISTINCT FROM old_at THEN RAISE EXCEPTION 'duplicate changed activity'; END IF;
 IF has_table_privilege(current_user,'dumich_connect.telegram_group_activity','SELECT') THEN RAISE EXCEPTION 'activity table exposed'; END IF;
END $$;
-- Group command authorization: real owner, explicit binding and registered contact.
BEGIN;
RESET ROLE;
INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES('tenant-a','60000000-0000-4000-8000-000000000001','alice',1,'owner') ON CONFLICT DO NOTHING;
INSERT INTO dumich_connect.notify_recipients(tenant_id,connection_id,actor_id,chat_id,bot_id,opted_in) VALUES('tenant-a','70000000-0000-4000-8000-000000000001','alice','12345','12345',true);
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
SELECT dumich_connect.set_telegram_chat('70000000-0000-4000-8000-000000000001',3,'-123',true,'10000000-0000-4000-8000-000000000001');
SELECT dumich_connect.manage_external_contacts('save','70000000-0000-4000-8000-000000000001','-123','cook123','Fixture cook','kitchen');
DO $group_test$ DECLARE ctx jsonb; k uuid:='90000000-0000-4000-8000-000000000111'; b uuid:='60000000-0000-4000-8000-000000000001'; c uuid:='70000000-0000-4000-8000-000000000001'; BEGIN
 ctx:=dumich_connect.group_task_context(c,repeat('a',64),'-123','12345','cook123');
 IF ctx IS NULL OR ctx->>'actor'<>'alice' OR ctx->>'board'<>b::text OR ctx->>'revision'<>'3' THEN RAISE EXCEPTION 'valid owner group context missing'; END IF;
 IF NOT (dumich_connect.private_task_routes(c,repeat('a',64),'12345') @> '[{"nick":"cook123","chat":"-123"}]'::jsonb) OR dumich_connect.private_task_routes(c,repeat('b',64),'12345')<>'[]'::jsonb OR dumich_connect.private_task_routes(c,repeat('a',64),'99999')<>'[]'::jsonb THEN RAISE EXCEPTION 'private route authorization failed'; END IF;
 IF dumich_connect.registration_context(c,repeat('a',64),'-123')->>'director'<>'12345' OR dumich_connect.registration_context(c,repeat('b',64),'-123') IS NOT NULL THEN RAISE EXCEPTION 'registration authorization missing'; END IF;
 IF dumich_connect.register_external_id(c,repeat('a',64),'-123','99999','56789','Aro','kitchen','100','9100')<>'denied' THEN RAISE EXCEPTION 'registration bypass'; END IF;
 IF dumich_connect.register_external_id(c,repeat('a',64),'-123','12345','56789','Aro','kitchen','101','9101')<>'registered' OR NOT (dumich_connect.private_task_routes(c,repeat('a',64),'12345') @> '[{"nick":"id_56789","name":"Aro"}]'::jsonb) THEN RAISE EXCEPTION 'verified ID registration failed'; END IF;
 IF dumich_connect.register_external_id(c,repeat('a',64),'-123','12345','56789','Other','bar','102','9102')<>'existing' THEN RAISE EXCEPTION 'verified ID overwrite'; END IF;
 IF dumich_connect.register_external_id(c,repeat('a',64),'-123','12345','56790','Cancel fixture','cancel','103','9103')<>'cancelled' OR dumich_connect.register_external_id(c,repeat('a',64),'-123','12345','56790','Cancel fixture','kitchen','103','9104')<>'duplicate' THEN RAISE EXCEPTION 'registration cancellation not durable'; END IF;
 IF dumich_connect.group_task_context(c,repeat('b',64),'-123','12345','cook123') IS NOT NULL OR dumich_connect.group_task_context(c,repeat('a',64),'-999','12345','cook123') IS NOT NULL OR dumich_connect.group_task_context(c,repeat('a',64),'-123','99999','cook123') IS NOT NULL OR dumich_connect.group_task_context(c,repeat('a',64),'-123','12345','unknown') IS NOT NULL THEN RAISE EXCEPTION 'group command authorization bypass'; END IF;
 PERFORM set_config('app.task_plan',jsonb_build_object('task',k,'board',b,'key','decision.'||repeat('b',64),'digest',repeat('c',64),'source','manual','dueDate',to_char(current_date+1,'YYYY-MM-DD'),'criterion','Menu approved','priority','normal','dueTime','12:00')::text,true);
 PERFORM dumich_tasks.create_task(b,k,'Group task fixture','alice');
 IF NOT EXISTS(SELECT 1 FROM dumich_tasks.tasks WHERE task_id=k AND audit_data->>'dueTime'='12:00' AND (due_at AT TIME ZONE 'Europe/Moscow')::time='12:00'::time) THEN RAISE EXCEPTION 'exact deadline missing'; END IF;
 IF NOT dumich_connect.claim_group_task(c,repeat('a',64),'-123','12345','cook123','12345','1234','9001') OR dumich_connect.claim_group_task(c,repeat('a',64),'-123','12345','cook123','12345','1234','9002') THEN RAISE EXCEPTION 'group confirmation claim not idempotent'; END IF;
 IF dumich_connect.claim_group_task(c,repeat('a',64),'-123','99999','cook123','12345','1235','9003') THEN RAISE EXCEPTION 'unauthorized claim'; END IF;
 IF dumich_connect.enqueue_external_delivery(b,k,c,'-123',3,'cook123')<>'pending' THEN RAISE EXCEPTION 'external outbox not queued'; END IF;
 PERFORM dumich_connect.manage_external_contacts('disable',c,'-123','cook123');
 IF dumich_connect.group_task_context(c,repeat('a',64),'-123','12345','cook123') IS NOT NULL THEN RAISE EXCEPTION 'disabled contact allowed'; END IF;
 PERFORM dumich_connect.manage_external_contacts('save',c,'-123','cook123','Fixture cook','kitchen');
END $group_test$;
RESET ROLE;
UPDATE dumich_connect.notify_recipients SET opted_in=false WHERE tenant_id='tenant-a' AND actor_id='alice';
SET ROLE dumich_app_dev;
DO $group_test$ BEGIN
 IF dumich_connect.group_task_context('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','12345','cook123') IS NOT NULL THEN RAISE EXCEPTION 'revoked director allowed'; END IF;
END $group_test$;
ROLLBACK;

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

-- MCP classified issue metadata, using current chat binding and actual task_links.
BEGIN;
RESET ROLE;
INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES('tenant-a','60000000-0000-4000-8000-000000000001','alice',1,'owner');
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $fn$
DECLARE o uuid:='10000000-0000-4000-8000-000000000001'; b uuid:='60000000-0000-4000-8000-000000000001'; k uuid:=gen_random_uuid(); r jsonb;
BEGIN
 BEGIN PERFORM dumich_telegram.mcp_issue_snapshot(o,current_date-1,current_date+1);RAISE EXCEPTION 'missing grant';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM dumich_business.chatgpt_set_access(o,ARRAY['communications'],7);
 BEGIN PERFORM dumich_telegram.mcp_issue_snapshot(o,current_date-1,current_date+1);RAISE EXCEPTION 'single section';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM dumich_business.chatgpt_set_access(o,ARRAY['communications','tasks'],7);
 PERFORM dumich_telegram.configure_route('-123','kitchen',b,'alice');
 r:=dumich_telegram.mcp_issue_snapshot(o,current_date-1,current_date+1);
 IF r->>'activeGroups' IS DISTINCT FROM '1' OR jsonb_array_length(r->'items')<>1 OR r#>>'{items,0,reviewStatus}' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'missing pending';END IF;
 PERFORM dumich_telegram.approve_message('-123','1',k,'Fixture task');
 r:=dumich_telegram.mcp_issue_snapshot(o,current_date-1,current_date+1);
 IF r#>>'{items,0,taskId}' IS DISTINCT FROM k::text OR r#>>'{items,0,reviewStatus}' IS DISTINCT FROM 'accepted' OR r#>>'{items,0,taskStatus}' IS DISTINCT FROM 'new' OR (r->'items'->0) ?| ARRAY['chatId','messageId','sender','text'] THEN RAISE EXCEPTION 'invalid link or private field';END IF;
 IF has_table_privilege(current_user,'dumich_telegram.task_links','SELECT') THEN RAISE EXCEPTION 'direct links read';END IF;
 PERFORM dumich_telegram.configure_chat('-123',false,true);
 r:=dumich_telegram.mcp_issue_snapshot(o,current_date-1,current_date+1);
 IF r->>'activeGroups' IS DISTINCT FROM '0' OR jsonb_array_length(r->'items')<>0 THEN RAISE EXCEPTION 'disabled chat leaked';END IF;
 PERFORM dumich_business.chatgpt_set_access(o,ARRAY[]::text[],1);
 BEGIN PERFORM dumich_telegram.mcp_issue_snapshot(o,current_date-1,current_date+1);RAISE EXCEPTION 'revoked access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.tenant_id','tenant-b',true);PERFORM set_config('app.actor_id','bob',true);
 BEGIN PERFORM dumich_telegram.mcp_issue_snapshot(o,current_date-1,current_date+1);RAISE EXCEPTION 'foreign object';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $fn$;
ROLLBACK;


-- Reply consent/storage candidate. No actual user messages or external calls.
BEGIN;
RESET ROLE;
INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES('tenant-a','60000000-0000-4000-8000-000000000001','alice',1,'owner');
INSERT INTO dumich_connect.notify_recipients(tenant_id,connection_id,actor_id,chat_id,bot_id,opted_in) VALUES('tenant-a','70000000-0000-4000-8000-000000000001','alice','12345','12345',true);
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $fn$ DECLARE c uuid:='70000000-0000-4000-8000-000000000001'; g uuid; d jsonb;BEGIN
 IF has_table_privilege(current_user,'dumich_telegram.task_replies','SELECT') OR has_table_privilege(current_user,'dumich_telegram.task_replies','INSERT') THEN RAISE EXCEPTION 'direct ciphertext access'; END IF;
 IF dumich_telegram.reply_capture(c,repeat('b',64),'-123','999','12345') IS NOT NULL THEN RAISE EXCEPTION 'wrong secret'; END IF;
 PERFORM dumich_telegram.reply_consent('enable',c,'-123',NULL,2);
 d:=dumich_telegram.reply_consent('list',NULL,NULL,NULL,NULL);
 g:=(d#>>'{groups,0,groupId}')::uuid;
 IF g IS NULL OR d#>>'{groups,0,optedIn}' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'consent auto granted or missing'; END IF;
 PERFORM dumich_telegram.reply_consent('opt_in',NULL,NULL,g,NULL);
 IF dumich_telegram.reply_consent('list',NULL,NULL,NULL,NULL)#>>'{groups,0,optedIn}' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'opt in missing'; END IF;
 PERFORM dumich_telegram.reply_consent('stop',NULL,NULL,g,NULL);
 IF dumich_telegram.reply_consent('list',NULL,NULL,NULL,NULL)#>>'{groups,0,optedIn}' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'stop failed'; END IF;
 PERFORM dumich_telegram.reply_consent('disable',c,'-123',NULL,NULL);
 IF jsonb_array_length(dumich_telegram.reply_consent('list',NULL,NULL,NULL,NULL)->'groups')<>0 THEN RAISE EXCEPTION 'group revoke failed'; END IF;
 BEGIN PERFORM dumich_telegram.reply_read('10000000-0000-4000-8000-000000000001',gen_random_uuid());RAISE EXCEPTION 'read bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $fn$;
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
RESET ROLE;
UPDATE dumich_tasks.tasks SET source_key='decision.'||repeat('9',64),audit_data=jsonb_build_object('sourceRef','decision.'||repeat('9',64),'criterion','Receipt')
 WHERE task_id='90000000-0000-4000-8000-000000000099';
SET ROLE dumich_engine_worker;
DO $$
DECLARE run uuid:='40000000-0000-4000-8000-000000000001'; claim uuid:=gen_random_uuid(); b uuid:='60000000-0000-4000-8000-000000000001'; k uuid:='90000000-0000-4000-8000-000000000099'; v jsonb;
BEGIN
 IF dumich_connect.card_work(run,'edit') IS NOT NULL THEN RAISE EXCEPTION 'missing lease'; END IF;
 IF NOT dumich_connect.engine_lease('acquire',run,NULL,'{}') THEN RAISE EXCEPTION 'missing engine'; END IF;
 v:=dumich_connect.dispatch_claim(run,claim);
 IF v->>'taskId' IS DISTINCT FROM k::text THEN RAISE EXCEPTION 'claim missing'; END IF;
 v:=dumich_connect.card_work(run,'details','tenant-a',b,k,claim);
 IF v->>'criteria' IS DISTINCT FROM 'Receipt' THEN RAISE EXCEPTION 'missing criteria'; END IF;
 IF NOT dumich_connect.dispatch_finish(run,'tenant-a',b,k,claim,'sent','399') THEN RAISE EXCEPTION 'lost dispatch'; END IF;
 IF dumich_connect.card_work(run,'confirm','tenant-a',b,k,claim,'photo',0,false) IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'card not linked'; END IF;
END $$;
RESET ROLE;
SET ROLE dumich_app_dev;
DO $$
DECLARE c uuid:='70000000-0000-4000-8000-000000000001'; k uuid:='90000000-0000-4000-8000-000000000099'; s text:=repeat('a',64); v jsonb;
BEGIN
 IF dumich_connect.card_transition(c,s,'-123','399','12345','999',k,0,'start','201',s) IS NOT NULL OR
 dumich_connect.card_transition(c,s,'-124','399','12345','12345',k,0,'start','201',s) IS NOT NULL OR
 dumich_connect.card_transition(c,s,'-123','398','12345','12345',k,0,'start','201',s) IS NOT NULL OR
 dumich_connect.card_transition(c,repeat('b',64),'-123','399','12345','12345',k,0,'start','201',s) IS NOT NULL THEN RAISE EXCEPTION 'callback scope bypass'; END IF;
 v:=dumich_connect.card_transition(c,s,'-123','399','12345','12345',k,0,'start','201',s);
 IF v->>'outcome' IS DISTINCT FROM 'authorized' OR v->>'actor' IS DISTINCT FROM 'alice' THEN RAISE EXCEPTION 'callback denied'; END IF;
 PERFORM dumich_tasks.move_task((v->>'board')::uuid,k,'in_progress',0);
 IF dumich_connect.card_transition(c,s,'-123','399','12345','12345',k,0,'start','201',repeat('c',64))->>'outcome' IS DISTINCT FROM 'duplicate' THEN RAISE EXCEPTION 'duplicate callback'; END IF;
 IF dumich_connect.card_transition(c,s,'-123','399','12345','12345',k,0,'start','202',repeat('c',64))->>'outcome' IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'stale callback'; END IF;
END $$;
RESET ROLE;
SET ROLE dumich_engine_worker;
DO $$
DECLARE run uuid:='40000000-0000-4000-8000-000000000001'; v jsonb;
BEGIN
 v:=dumich_connect.card_work(run,'edit');
 IF v->>'messageId' IS DISTINCT FROM '399' OR v->>'status' IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'missing edit'; END IF;
 PERFORM dumich_connect.card_work(run,'confirm','tenant-a',(v->>'boardId')::uuid,(v->>'taskId')::uuid,NULL,'photo',1,false);
 IF dumich_connect.card_work(run,'edit') IS NOT NULL THEN RAISE EXCEPTION 'duplicate edit'; END IF;
END $$;

-- Complete database-side reply lifecycle with synthetic envelope only.
RESET ROLE;
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $fn$
DECLARE c uuid:='70000000-0000-4000-8000-000000000001'; k uuid:='90000000-0000-4000-8000-000000000099'; o uuid:='10000000-0000-4000-8000-000000000001'; g uuid; v jsonb; e jsonb; d jsonb; s timestamptz;
BEGIN
 BEGIN PERFORM dumich_telegram.reply_consent('enable',c,'-123',NULL,31);RAISE EXCEPTION '31-day retention allowed';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 PERFORM dumich_telegram.reply_consent('enable',c,'-123',NULL,30);
 g:=(dumich_telegram.reply_consent('list',NULL,NULL,NULL,NULL)#>>'{groups,0,groupId}')::uuid;
 IF dumich_telegram.reply_capture(c,repeat('a',64),'-123','399','12345') IS NOT NULL THEN RAISE EXCEPTION 'missing individual consent';END IF;
 -- Webhook intentionally clears actor context; user operations start a fresh authenticated lease.
 PERFORM set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
 PERFORM dumich_telegram.reply_consent('opt_in',NULL,NULL,g,NULL);
 IF dumich_telegram.reply_capture(c,repeat('a',64),'-123','399','99999') IS NOT NULL OR dumich_telegram.reply_capture(c,repeat('a',64),'-999','399','12345') IS NOT NULL THEN RAISE EXCEPTION 'sender or chat bypass';END IF;
 v:=dumich_telegram.reply_capture(c,repeat('a',64),'-123','399','12345');
 IF v->>'taskId' IS DISTINCT FROM k::text THEN RAISE EXCEPTION 'missing verified context';END IF;
 s:=date_trunc('milliseconds',now());
 e:=jsonb_build_object('messageId','400','receivedAt',s,'expiresAt',least(s+interval '720 hours',(v->>'consentUntil')::timestamptz),'keyVersion','fixture-v1','iv',repeat('A',16),'ciphertext','YQ==','tag',repeat('A',22)||'==');
 IF NOT dumich_telegram.reply_store(c,repeat('a',64),'-123','399','12345',v,e) THEN RAISE EXCEPTION 'reply not stored';END IF;
 IF dumich_telegram.reply_store(c,repeat('a',64),'-123','399','12345',v,e) THEN RAISE EXCEPTION 'duplicate reply';END IF;
 PERFORM set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
 PERFORM dumich_business.chatgpt_set_access(o,ARRAY['tasks','communications'],1);
 d:=dumich_telegram.reply_read(o,k);
 IF jsonb_array_length(d->'rows')<>1 OR d#>>'{rows,0,record,ciphertext}' IS DISTINCT FROM 'YQ==' THEN RAISE EXCEPTION 'missing stored envelope';END IF;
 BEGIN PERFORM dumich_telegram.reply_read('10000000-0000-4000-8000-000000000002',k);RAISE EXCEPTION 'foreign object';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $fn$;
-- Only in the disposable fixture: add one expired envelope and assert lease-gated deletion.
RESET ROLE;
INSERT INTO dumich_telegram.task_replies(tenant_id,consent_id,connection_id,chat_id,message_id,board_id,task_id,assignment_epoch,received_at,expires_at,key_version,iv,ciphertext,tag)
 SELECT tenant_id,consent_id,connection_id,chat_id,'401',board_id,task_id,assignment_epoch,now()-interval '720 hours',now()-interval '1 hour',key_version,iv,ciphertext,tag
 FROM dumich_telegram.task_replies WHERE tenant_id='tenant-a' AND message_id='400';
SET ROLE dumich_engine_worker;
DO $fn$ BEGIN
 BEGIN PERFORM dumich_telegram.purge_expired_replies(gen_random_uuid());RAISE EXCEPTION 'purge without lease';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF dumich_telegram.purge_expired_replies('40000000-0000-4000-8000-000000000001')<>1 THEN RAISE EXCEPTION 'expired reply not purged';END IF;
END $fn$;
RESET ROLE;
DO $fn$ BEGIN
 IF (SELECT count(*) FROM dumich_telegram.task_replies WHERE tenant_id='tenant-a')<>1 OR NOT EXISTS(SELECT 1 FROM dumich_telegram.task_replies WHERE tenant_id='tenant-a' AND message_id='400') THEN RAISE EXCEPTION 'purge removed active reply';END IF;
END $fn$;
SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $fn$
DECLARE c uuid:='70000000-0000-4000-8000-000000000001'; k uuid:='90000000-0000-4000-8000-000000000099'; o uuid:='10000000-0000-4000-8000-000000000001'; g uuid;
BEGIN
 g:=(dumich_telegram.reply_consent('list',NULL,NULL,NULL,NULL)#>>'{groups,0,groupId}')::uuid;
 PERFORM dumich_telegram.reply_consent('stop',NULL,NULL,g,NULL);
 IF jsonb_array_length(dumich_telegram.reply_read(o,k)->'rows')<>0 THEN RAISE EXCEPTION 'revoked reply visible';END IF;
 IF dumich_telegram.reply_capture(c,repeat('a',64),'-123','399','12345') IS NOT NULL THEN RAISE EXCEPTION 'revoked capture';END IF;
 PERFORM set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
 PERFORM dumich_telegram.reply_consent('disable',c,'-123',NULL,NULL);
END $fn$;
RESET ROLE;
DO $fn$ BEGIN IF EXISTS(SELECT 1 FROM dumich_telegram.task_replies WHERE tenant_id='tenant-a') THEN RAISE EXCEPTION 'revocation did not delete ciphertext';END IF;END $fn$;

UPDATE dumich_connect.notify_recipients SET opted_in=false WHERE tenant_id='tenant-a';
SET ROLE dumich_app_dev;
DO $$ BEGIN
 IF dumich_connect.card_transition('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','399','12345','12345','90000000-0000-4000-8000-000000000099',1,'review','203',repeat('d',64)) IS NOT NULL THEN RAISE EXCEPTION 'revoked consent'; END IF;
END $$;

ROLLBACK;
SELECT dumich_connect.manage('pause','70000000-0000-4000-8000-000000000001','{"revision":3}');
DO $$ BEGIN
 IF dumich_connect.accept_telegram('70000000-0000-4000-8000-000000000001',repeat('a',64),'-123','2','2','kitchen','normal') THEN RAISE EXCEPTION 'paused webhook accepted';END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM dumich_telegram.inbox WHERE tenant_id='tenant-a' AND chat_id='-123')<>1 THEN RAISE EXCEPTION 'inbox deduplication failed';END IF;
END $$;
