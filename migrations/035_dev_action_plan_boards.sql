-- Action Plan: preserve source status and require independent acceptance.
BEGIN;
SET LOCAL search_path=pg_catalog;
ALTER TABLE dumich_tasks.tasks ADD COLUMN source_key text, ADD COLUMN audit_data jsonb;
ALTER TABLE dumich_tasks.tasks ADD CONSTRAINT task_audit_pair CHECK ((source_key IS NULL)=(audit_data IS NULL));
ALTER TABLE dumich_tasks.tasks ADD CONSTRAINT task_source_unique UNIQUE(tenant_id,source_key);
GRANT UPDATE(audit_data) ON dumich_tasks.tasks TO dumich_board_acl;
CREATE FUNCTION dumich_tasks.import_action_plan(b uuid, payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); item jsonb; k uuid; n integer:=0; skipped integer:=0; st text; dt date;
BEGIN
 IF dumich_tasks.board_role(t,b) IS DISTINCT FROM 'owner' OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin','manager')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'array' OR jsonb_array_length(payload) NOT BETWEEN 1 AND 100 OR octet_length(payload::text)>240000 THEN RAISE EXCEPTION 'Invalid import' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t||':action-plan',0));
 FOR item IN SELECT value FROM jsonb_array_elements(payload) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR coalesce(item->>'sourceKey','') !~ '^[A-Za-z0-9:_-]{1,160}$' OR coalesce(item->>'number','') !~ '^[1-9][0-9]{0,5}$' OR length(btrim(coalesce(item->>'observation',''))) NOT BETWEEN 1 AND 4000 OR length(coalesce(item->>'zone','')) NOT BETWEEN 1 AND 300 OR coalesce(item->>'dueDate','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR coalesce(item->>'sourceStatus','') NOT IN ('Не начата','🟡 В работе','🔎 На проверке','✅ Выполнена') OR octet_length(item::text)>12000 THEN RAISE EXCEPTION 'Invalid source row' USING ERRCODE='22023'; END IF;
  dt:=(item->>'dueDate')::date;
  st:=CASE item->>'sourceStatus' WHEN 'Не начата' THEN 'new' WHEN '🟡 В работе' THEN 'in_progress' ELSE 'review' END;
  INSERT INTO dumich_tasks.tasks(tenant_id,board_id,task_id,title,status,due_at,source_key,audit_data)
  VALUES(t,b,gen_random_uuid(),left('№'||(item->>'number')||' · '||(item->>'observation'),200),st,((dt+1)::timestamp AT TIME ZONE 'Europe/Moscow')-interval '1 second',item->>'sourceKey',item-'sourceKey'-'acceptance')
  ON CONFLICT(tenant_id,source_key) DO NOTHING RETURNING task_id INTO k;
  IF FOUND THEN n:=n+1; ELSE skipped:=skipped+1; END IF;
 END LOOP;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'task.action_plan_import',now(),a,'success',jsonb_build_object('boardId',b,'created',n,'skipped',skipped));
 RETURN jsonb_build_object('created',n,'skipped',skipped);
END $$;
CREATE FUNCTION dumich_tasks.accept_audit_task(b uuid,k uuid,r bigint,decision text,evidence text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); v bigint;
BEGIN
 IF dumich_tasks.board_role(t,b) IS DISTINCT FROM 'owner' OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin','manager')) OR decision IS NULL OR decision NOT IN ('accept','return') OR r IS NULL OR r<0 OR length(btrim(coalesce(evidence,''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 UPDATE dumich_tasks.tasks SET status=CASE decision WHEN 'accept' THEN 'done' ELSE 'in_progress' END,revision=revision+1,audit_data=audit_data||jsonb_build_object('acceptance',jsonb_build_object('decision',decision,'evidence',btrim(evidence),'actorId',a,'at',now())) WHERE tenant_id=t AND board_id=b AND task_id=k AND revision=r AND status='review' AND audit_data IS NOT NULL RETURNING revision INTO v;
 IF NOT FOUND THEN RAISE EXCEPTION 'Task unavailable or stale' USING ERRCODE='42501'; END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'task.audit_review',now(),a,'success',jsonb_build_object('boardId',b,'taskId',k,'decision',decision,'revision',v));
 RETURN v;
END $$;
-- Neon migration owner may have ADMIN but not SET on the function owner.
DO $$ BEGIN
 IF has_schema_privilege('dumich_board_acl','dumich_tasks','CREATE') THEN RAISE EXCEPTION 'Unexpected board ACL CREATE'; END IF;
 PERFORM set_config('dumich.migration_restore_set',CASE WHEN pg_has_role(current_user,'dumich_board_acl','SET') THEN 'false' ELSE 'true' END,true);
 IF current_setting('dumich.migration_restore_set')='true' THEN EXECUTE format('GRANT dumich_board_acl TO %I WITH SET TRUE',current_user); END IF;
END $$;
GRANT CREATE ON SCHEMA dumich_tasks TO dumich_board_acl;
SET LOCAL ROLE dumich_board_acl;
CREATE OR REPLACE FUNCTION dumich_tasks.move_task(b uuid,k uuid,s text,r bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); v bigint;
BEGIN
 IF s IS NULL OR s NOT IN ('new','in_progress','review','done') OR r IS NULL OR r<0 OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin','manager')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 UPDATE dumich_tasks.tasks SET status=s,revision=revision+1 WHERE tenant_id=t AND board_id=b AND task_id=k AND revision=r AND (audit_data IS NULL OR (s<>'done' AND status<>'done')) RETURNING revision INTO v;
 IF NOT FOUND THEN RAISE EXCEPTION 'Task unavailable, stale or requires acceptance' USING ERRCODE='42501'; END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'task.move',now(),a,'success',jsonb_build_object('boardId',b,'taskId',k,'revision',v));
 RETURN v;
END $$;
RESET ROLE;
REVOKE ALL ON FUNCTION dumich_tasks.import_action_plan(uuid,jsonb),dumich_tasks.accept_audit_task(uuid,uuid,bigint,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.import_action_plan(uuid,jsonb),dumich_tasks.accept_audit_task(uuid,uuid,bigint,text,text) TO dumich_app_dev;
ALTER FUNCTION dumich_tasks.import_action_plan(uuid,jsonb) OWNER TO dumich_board_acl;
ALTER FUNCTION dumich_tasks.accept_audit_task(uuid,uuid,bigint,text,text) OWNER TO dumich_board_acl;
REVOKE CREATE ON SCHEMA dumich_tasks FROM dumich_board_acl;
DO $$ BEGIN
 IF current_setting('dumich.migration_restore_set')='true' THEN EXECUTE format('REVOKE SET OPTION FOR dumich_board_acl FROM %I',current_user); END IF;
END $$;
COMMIT;
