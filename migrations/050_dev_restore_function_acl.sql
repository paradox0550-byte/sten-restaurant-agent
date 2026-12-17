-- Exact grants from 030, 039-046. No schema, table, user or RLS policy changes.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
DO $repair$
DECLARE
 spec record; fn regprocedure; admin_name name:=current_user;
 can_set boolean; self_grant boolean;
BEGIN
 IF current_user<>session_user OR current_database()<>'neondb' THEN RAISE EXCEPTION 'unexpected context'; END IF;
 FOR spec IN SELECT * FROM (VALUES
 ('dumich_business.chatgpt_permissions()','dumich_business_writer','dumich_app_dev,dumich_mcp_telegram_reader,dumich_reply_acl'),
 ('dumich_business.chatgpt_set_access(uuid,text[],integer)','dumich_business_writer','dumich_app_dev'),
 ('dumich_connect.board_delivery_status(uuid)','dumich_board_delivery_acl','dumich_app_dev'),
 ('dumich_connect.enqueue_board_delivery(uuid,uuid,uuid,text,bigint)','dumich_board_delivery_acl','dumich_app_dev'),
 ('dumich_connect.card_transition(uuid,text,text,text,text,text,uuid,bigint,text,text,text)','dumich_card_acl','dumich_app_dev'),
 ('dumich_connect.card_work(uuid,text,text,uuid,uuid,uuid,text,bigint,boolean)','dumich_card_acl','dumich_engine_worker'),
 ('dumich_tasks.people(uuid)','dumich_results_acl','dumich_app_dev'),
 ('dumich_tasks.submit_result(uuid,uuid,bigint,text,int,int,bytea)','dumich_results_acl','dumich_app_dev'),
 ('dumich_tasks.result_image(uuid,uuid,bigint)','dumich_results_acl','dumich_app_dev'),
 ('dumich_tasks.measure(uuid,uuid,bigint,jsonb)','dumich_impact_acl','dumich_app_dev'),
 ('dumich_tasks.invitation(text,uuid,text,text,uuid)','dumich_invite_acl','dumich_app_dev'),
 ('dumich_business.mcp_link_admin(text,text)','dumich_mcp_link_acl','dumich_app_dev'),
 ('dumich_business.mcp_link_claim(text,text)','dumich_mcp_link_acl','dumich_app_dev'),
 ('dumich_business.mcp_link_resolve(text)','dumich_mcp_link_acl','dumich_app_dev'),
 ('dumich_telegram.mcp_issue_snapshot(uuid,date,date)','dumich_mcp_telegram_reader','dumich_app_dev'),
 ('dumich_telegram.reply_consent(text,uuid,text,uuid,integer)','dumich_reply_acl','dumich_app_dev'),
 ('dumich_telegram.reply_capture(uuid,text,text,text,text)','dumich_reply_acl','dumich_app_dev'),
 ('dumich_telegram.reply_store(uuid,text,text,text,text,jsonb,jsonb)','dumich_reply_acl','dumich_app_dev'),
 ('dumich_telegram.reply_read(uuid,uuid)','dumich_reply_acl','dumich_app_dev'),
 ('dumich_telegram.purge_expired_replies(uuid)','dumich_reply_purge','dumich_engine_worker')
 ) AS acl(signature,owner_name,recipients) LOOP
  fn:=spec.signature::regprocedure;
  IF NOT EXISTS(SELECT FROM pg_proc p JOIN pg_roles r ON p.proowner=r.oid
    WHERE p.oid=fn AND p.prosecdef AND r.rolname=spec.owner_name AND NOT r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls)
  THEN RAISE EXCEPTION 'unexpected owner or function'; END IF;
  can_set:=pg_has_role(admin_name,spec.owner_name,'SET');
  IF NOT can_set THEN
   SELECT EXISTS(SELECT FROM pg_auth_members WHERE roleid=spec.owner_name::regrole AND member=admin_name::regrole
    AND grantor=admin_name::regrole) INTO self_grant;
   EXECUTE format('GRANT %I TO %I WITH SET TRUE%s',spec.owner_name,admin_name,CASE WHEN self_grant THEN '' ELSE ', INHERIT FALSE' END);
  END IF;
  EXECUTE format('SET LOCAL ROLE %I',spec.owner_name);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s',fn,spec.recipients);
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',fn);
  RESET ROLE;
  IF NOT can_set THEN
   IF self_grant THEN EXECUTE format('GRANT %I TO %I WITH SET FALSE',spec.owner_name,admin_name);
   ELSE EXECUTE format('REVOKE %I FROM %I',spec.owner_name,admin_name); END IF;
  END IF;
  IF has_function_privilege('public',fn,'EXECUTE') OR EXISTS(
   SELECT FROM unnest(string_to_array(spec.recipients,',')) AS recipients(recipient)
   WHERE NOT has_function_privilege(recipient,fn,'EXECUTE'))
   OR pg_has_role(admin_name,spec.owner_name,'SET')<>can_set
  THEN RAISE EXCEPTION 'unexpected privilege'; END IF;
 END LOOP;
END $repair$;
COMMIT;
