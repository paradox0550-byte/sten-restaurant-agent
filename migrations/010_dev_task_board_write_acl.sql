-- Candidate: active membership and narrow task status mutation. Other writes stay closed.
BEGIN;
SET LOCAL search_path=pg_catalog;
GRANT USAGE ON SCHEMA public TO dumich_board_acl;
GRANT SELECT (tenant_id,auth_user_id,role,status) ON public.dumrauf_auth_memberships TO dumich_board_acl;
CREATE POLICY board_acl_active_membership ON public.dumrauf_auth_memberships FOR SELECT TO dumich_board_acl USING (tenant_id=current_setting('app.tenant_id',true) AND auth_user_id=current_setting('app.actor_id',true));
CREATE OR REPLACE FUNCTION dumich_tasks.board_role(t text,b uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $$ SELECT m.role FROM dumich_tasks.members m JOIN public.dumrauf_auth_memberships a ON a.tenant_id=m.tenant_id AND a.auth_user_id=m.actor_id WHERE m.tenant_id=t AND m.board_id=b AND m.actor_id=current_setting('app.actor_id',true) AND t=current_setting('app.tenant_id',true) AND a.status='active' $$;
CREATE POLICY acl_task_read ON dumich_tasks.tasks FOR SELECT TO dumich_board_acl USING (dumich_tasks.board_role(tenant_id,board_id) IN ('owner','editor'));
CREATE POLICY acl_task_update ON dumich_tasks.tasks FOR UPDATE TO dumich_board_acl USING (dumich_tasks.board_role(tenant_id,board_id) IN ('owner','editor')) WITH CHECK (dumich_tasks.board_role(tenant_id,board_id) IN ('owner','editor'));
GRANT SELECT ON dumich_tasks.tasks TO dumich_board_acl;
GRANT UPDATE(status,revision) ON dumich_tasks.tasks TO dumich_board_acl;
GRANT INSERT(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) ON public.dumrauf_runtime_audit TO dumich_board_acl;
CREATE POLICY board_acl_audit ON public.dumrauf_runtime_audit FOR INSERT TO dumich_board_acl WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE FUNCTION dumich_tasks.move_task(b uuid,k uuid,s text,r bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); v bigint;
BEGIN
 IF s IS NULL OR s NOT IN ('new','in_progress','review','done') OR r IS NULL OR r<0 OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin','manager')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 UPDATE dumich_tasks.tasks SET status=s,revision=revision+1 WHERE tenant_id=t AND board_id=b AND task_id=k AND revision=r RETURNING revision INTO v;
 IF NOT FOUND THEN RAISE EXCEPTION 'Task unavailable or stale' USING ERRCODE='42501'; END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'task.move',now(),a,'success',jsonb_build_object('boardId',b,'taskId',k,'revision',v));
 RETURN v;
END $$;
ALTER FUNCTION dumich_tasks.move_task(uuid,uuid,text,bigint) OWNER TO dumich_board_acl;
REVOKE ALL ON FUNCTION dumich_tasks.move_task(uuid,uuid,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.move_task(uuid,uuid,text,bigint) TO dumich_app_dev;
COMMIT;
