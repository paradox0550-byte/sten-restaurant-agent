BEGIN;
SET LOCAL search_path=pg_catalog;
GRANT INSERT ON dumich_tasks.boards,dumich_tasks.members,dumich_tasks.tasks TO dumich_board_acl;
CREATE POLICY acl_board_create ON dumich_tasks.boards FOR INSERT TO dumich_board_acl WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY acl_owner_create ON dumich_tasks.members FOR INSERT TO dumich_board_acl WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true) AND slot=1 AND role='owner');
CREATE POLICY acl_task_create ON dumich_tasks.tasks FOR INSERT TO dumich_board_acl WITH CHECK (dumich_tasks.board_role(tenant_id,board_id) IN ('owner','editor'));
CREATE FUNCTION dumich_tasks.create_board(b uuid,n text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin','manager')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 INSERT INTO dumich_tasks.boards(tenant_id,board_id,title) VALUES(t,b,n);
 INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES(t,b,a,1,'owner');
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'board.create',now(),a,'success',jsonb_build_object('boardId',b));
END $$;
CREATE FUNCTION dumich_tasks.create_task(b uuid,k uuid,n text,assignee text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin','manager')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 INSERT INTO dumich_tasks.tasks(tenant_id,board_id,task_id,title,assignee_id) VALUES(t,b,k,n,assignee);
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'task.create',now(),a,'success',jsonb_build_object('boardId',b,'taskId',k));
END $$;
ALTER FUNCTION dumich_tasks.create_board(uuid,text) OWNER TO dumich_board_acl;
ALTER FUNCTION dumich_tasks.create_task(uuid,uuid,text,text) OWNER TO dumich_board_acl;
REVOKE ALL ON FUNCTION dumich_tasks.create_board(uuid,text),dumich_tasks.create_task(uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.create_board(uuid,text),dumich_tasks.create_task(uuid,uuid,text,text) TO dumich_app_dev;
COMMIT;
