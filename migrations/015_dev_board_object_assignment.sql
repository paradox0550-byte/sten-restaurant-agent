BEGIN;
SET LOCAL search_path=pg_catalog;
ALTER TABLE dumich_tasks.boards ADD COLUMN object_id uuid;
ALTER TABLE dumich_tasks.boards ADD FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id);
GRANT SELECT ON dumich_tasks.boards TO dumich_board_acl;
GRANT UPDATE(object_id) ON dumich_tasks.boards TO dumich_board_acl;
CREATE POLICY acl_board_link ON dumich_tasks.boards FOR ALL TO dumich_board_acl USING (tenant_id=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_tasks.edit_board_item(b uuid,k uuid,target text,rev bigint,object_key uuid,operation text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); br text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||b::text,0));
 br:=dumich_tasks.board_role(t,b);
 IF br IS NULL OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin','manager')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF operation='link' AND br='owner' THEN
 UPDATE dumich_tasks.boards SET object_id=object_key WHERE tenant_id=t AND board_id=b;
 ELSIF operation='assign' AND br IN ('owner','editor') THEN
 IF target IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dumich_tasks.members m JOIN public.dumrauf_auth_memberships u ON u.tenant_id=m.tenant_id AND u.auth_user_id=m.actor_id WHERE m.tenant_id=t AND m.board_id=b AND m.actor_id=target AND u.status='active') THEN RAISE EXCEPTION 'Member unavailable' USING ERRCODE='42501'; END IF;
 UPDATE dumich_tasks.tasks SET assignee_id=target,revision=revision+1 WHERE tenant_id=t AND board_id=b AND task_id=k AND revision=rev;
 ELSE RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Item unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'board.'||operation,now(),a,'success',jsonb_build_object('boardId',b,'taskId',k,'objectId',object_key,'assigneeId',target));
END $$;
ALTER FUNCTION dumich_tasks.edit_board_item(uuid,uuid,text,bigint,uuid,text) OWNER TO dumich_board_acl;
REVOKE ALL ON FUNCTION dumich_tasks.edit_board_item(uuid,uuid,text,bigint,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.edit_board_item(uuid,uuid,text,bigint,uuid,text) TO dumich_app_dev;
COMMIT;
