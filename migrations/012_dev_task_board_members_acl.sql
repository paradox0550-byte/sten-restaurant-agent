BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE POLICY acl_members_owner_read ON dumich_tasks.members FOR SELECT TO dumich_board_acl USING (tenant_id=current_setting('app.tenant_id',true));
-- The helper role is NOLOGIN and not granted to runtime. All callable functions constrain tenant and actor.
GRANT UPDATE(role),DELETE ON dumich_tasks.members TO dumich_board_acl;
GRANT UPDATE(assignee_id) ON dumich_tasks.tasks TO dumich_board_acl;
CREATE POLICY acl_members_insert ON dumich_tasks.members FOR INSERT TO dumich_board_acl WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND slot>1);
CREATE POLICY acl_members_update ON dumich_tasks.members FOR UPDATE TO dumich_board_acl USING (tenant_id=current_setting('app.tenant_id',true) AND slot>1) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND slot>1);
CREATE POLICY acl_members_delete ON dumich_tasks.members FOR DELETE TO dumich_board_acl USING (tenant_id=current_setting('app.tenant_id',true) AND slot>1);
CREATE POLICY acl_target_membership ON public.dumrauf_auth_memberships FOR SELECT TO dumich_board_acl USING (tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_tasks.manage_member(b uuid,target text,action text,desired text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); free_slot smallint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||b::text,0));
 IF dumich_tasks.board_role(t,b) IS DISTINCT FROM 'owner' OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin','manager')) OR target IS NULL OR target=a THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF action='add' AND desired IN ('editor','viewer') THEN
  IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=target AND status='active') THEN RAISE EXCEPTION 'Member unavailable' USING ERRCODE='42501'; END IF;
  SELECT s INTO free_slot FROM generate_series(2,5) s WHERE NOT EXISTS(SELECT 1 FROM dumich_tasks.members WHERE tenant_id=t AND board_id=b AND slot=s) ORDER BY s LIMIT 1;
  IF free_slot IS NULL THEN RAISE EXCEPTION 'Board full' USING ERRCODE='42501'; END IF;
  INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES(t,b,target,free_slot,desired);
 ELSIF action='change' AND desired IN ('editor','viewer') THEN
  UPDATE dumich_tasks.members SET role=desired WHERE tenant_id=t AND board_id=b AND actor_id=target AND slot>1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Member unavailable' USING ERRCODE='42501'; END IF;
 ELSIF action='change' AND desired='remove' THEN
  UPDATE dumich_tasks.tasks SET assignee_id=NULL,revision=revision+1 WHERE tenant_id=t AND board_id=b AND assignee_id=target;
  DELETE FROM dumich_tasks.members WHERE tenant_id=t AND board_id=b AND actor_id=target AND slot>1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Member unavailable' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'board.member.'||action,now(),a,'success',jsonb_build_object('boardId',b,'actorId',target,'role',desired));
END $$;
ALTER FUNCTION dumich_tasks.manage_member(uuid,text,text,text) OWNER TO dumich_board_acl;
REVOKE ALL ON FUNCTION dumich_tasks.manage_member(uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.manage_member(uuid,text,text,text) TO dumich_app_dev;
COMMIT;
