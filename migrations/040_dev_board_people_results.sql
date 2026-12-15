-- Only the existing application actor and tenant can resolve their board.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE ROLE dumich_results_acl NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_results_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_org,dumich_connect,dumich_tasks TO dumich_results_acl;
GRANT CREATE ON SCHEMA dumich_tasks TO dumich_results_acl;
CREATE TABLE dumich_tasks.result_images(
 tenant_id text NOT NULL, board_id uuid NOT NULL, task_id uuid NOT NULL, revision bigint NOT NULL,
 width int NOT NULL CHECK(width BETWEEN 1 AND 384), height int NOT NULL CHECK(height BETWEEN 1 AND 384),
 rgb bytea NOT NULL CHECK(octet_length(rgb)=width*height*3),
 PRIMARY KEY(tenant_id,board_id,task_id,revision),
 FOREIGN KEY(tenant_id,board_id,task_id) REFERENCES dumich_tasks.tasks(tenant_id,board_id,task_id)
);
ALTER TABLE dumich_tasks.result_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_tasks.result_images FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_tasks.result_images FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT ON dumich_tasks.result_images TO dumich_results_acl;
GRANT SELECT(tenant_id,auth_user_id,role,status) ON public.dumrauf_auth_memberships TO dumich_results_acl;
GRANT SELECT(tenant_id,actor_id,board_id,role,slot) ON dumich_tasks.members TO dumich_results_acl;
GRANT SELECT(tenant_id,board_id,title,object_id) ON dumich_tasks.boards TO dumich_results_acl;
GRANT SELECT(tenant_id,object_id,name,active) ON dumich_org.objects TO dumich_results_acl;
GRANT SELECT(tenant_id,actor_id,opted_in,bot_id,connection_id) ON dumich_connect.notify_recipients TO dumich_results_acl;
GRANT SELECT(tenant_id,connection_id,state,revision,bot_id) ON dumich_connect.telegram_webhooks TO dumich_results_acl;
GRANT SELECT(tenant_id,connection_id,provider,state,revision,enabled) ON dumich_connect.connections TO dumich_results_acl;
GRANT SELECT(tenant_id,board_id,task_id,assignee_id,status,revision,audit_data),UPDATE(status,revision,audit_data) ON dumich_tasks.tasks TO dumich_results_acl;
GRANT INSERT(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) ON public.dumrauf_runtime_audit TO dumich_results_acl;
CREATE POLICY result_audit ON public.dumrauf_runtime_audit FOR INSERT TO dumich_results_acl WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
DO $$
DECLARE tab regclass;
BEGIN
 FOREACH tab IN ARRAY ARRAY['public.dumrauf_auth_memberships','dumich_tasks.members','dumich_tasks.boards','dumich_tasks.tasks','dumich_tasks.result_images','dumich_org.objects','dumich_connect.notify_recipients','dumich_connect.telegram_webhooks','dumich_connect.connections']::regclass[] LOOP
  EXECUTE format('CREATE POLICY result_read ON %s FOR SELECT TO dumich_results_acl USING (tenant_id=current_setting(''app.tenant_id'',true))',tab);
 END LOOP;
END $$;
CREATE POLICY result_submit ON dumich_tasks.tasks FOR UPDATE TO dumich_results_acl USING(tenant_id=current_setting('app.tenant_id',true) AND assignee_id=current_setting('app.actor_id',true) AND status='in_progress') WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND assignee_id=current_setting('app.actor_id',true) AND status='review');
CREATE POLICY result_photo ON dumich_tasks.result_images FOR INSERT TO dumich_results_acl WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_tasks.people(b uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); admin boolean;
BEGIN
 SELECT role IN ('owner','admin') INTO admin FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active';
 IF admin IS NULL OR (b IS NULL AND NOT admin) OR (b IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dumich_tasks.members WHERE tenant_id=t AND board_id=b AND actor_id=a)) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('actorId',u.auth_user_id,'self',u.auth_user_id=a,
 'role',CASE WHEN admin THEN u.role END,'boardRole',m.role,'slot',m.slot,
 'telegram',CASE WHEN admin THEN EXISTS(SELECT 1 FROM dumich_connect.notify_recipients r JOIN dumich_connect.telegram_webhooks w USING(tenant_id,connection_id,bot_id)
 JOIN dumich_connect.connections c ON c.tenant_id=t AND c.connection_id=w.connection_id AND c.revision=w.revision
 WHERE r.tenant_id=t AND r.actor_id=u.auth_user_id AND r.opted_in AND w.state='active' AND c.enabled AND c.state='verified' AND c.provider='telegram') END,
 'boards',CASE WHEN b IS NULL AND admin THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('name',d.title,'role',x.role,'object',o.name) ORDER BY d.title),'[]'::jsonb)
 FROM dumich_tasks.members x JOIN dumich_tasks.boards d USING(tenant_id,board_id)
 LEFT JOIN dumich_org.objects o ON o.tenant_id=t AND o.object_id=d.object_id AND o.active
 WHERE x.tenant_id=t AND x.actor_id=u.auth_user_id AND EXISTS(SELECT 1 FROM dumich_tasks.members mine WHERE mine.tenant_id=t AND mine.board_id=x.board_id AND mine.actor_id=a)) END)
 ORDER BY u.auth_user_id),'[]'::jsonb)
 FROM public.dumrauf_auth_memberships u LEFT JOIN dumich_tasks.members m ON m.tenant_id=t AND m.board_id=b AND m.actor_id=u.auth_user_id
 WHERE u.tenant_id=t AND u.status='active' AND (b IS NULL OR m.slot IS NOT NULL));
END $$;
CREATE FUNCTION dumich_tasks.submit_result(b uuid,k uuid,r bigint,n text,w int,h int,img bytea) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); v bigint;
BEGIN
 IF length(btrim(coalesce(n,''))) NOT BETWEEN 1 AND 1600 OR (img IS NULL AND (w IS NOT NULL OR h IS NOT NULL)) OR
  (img IS NOT NULL AND (w IS NULL OR h IS NULL OR w NOT BETWEEN 1 AND 384 OR h NOT BETWEEN 1 AND 384 OR octet_length(img)<>w*h*3)) THEN RAISE EXCEPTION 'Invalid evidence' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships u JOIN dumich_tasks.members m ON m.tenant_id=u.tenant_id AND m.actor_id=u.auth_user_id WHERE u.tenant_id=t AND u.auth_user_id=a AND u.status='active' AND u.role IN ('owner','admin','manager') AND m.board_id=b AND m.role IN ('owner','editor')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 UPDATE dumich_tasks.tasks SET status='review',revision=revision+1,audit_data=jsonb_set(audit_data,'{reports}',coalesce(audit_data->'reports','[]'::jsonb)||jsonb_build_array(jsonb_build_object('at',now(),'actor',a,'note',btrim(n),'revision',r+1,'photo',img IS NOT NULL)))
 WHERE tenant_id=t AND board_id=b AND task_id=k AND status='in_progress' AND assignee_id=a AND revision=r AND audit_data IS NOT NULL AND coalesce(jsonb_array_length(audit_data->'reports'),0)<30 RETURNING revision INTO v;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale or denied' USING ERRCODE='42501'; END IF;
 IF img IS NOT NULL THEN INSERT INTO dumich_tasks.result_images VALUES(t,b,k,v,w,h,img); END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'task.result',now(),a,'success',jsonb_build_object('task',k,'board',b,'revision',v,'photo',img IS NOT NULL));
 RETURN v;
END $$;
CREATE FUNCTION dumich_tasks.result_image(b uuid,k uuid,r bigint) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('width',p.width,'height',p.height,'rgb',replace(encode(p.rgb,'base64'),chr(10),''))
 FROM dumich_tasks.result_images p JOIN dumich_tasks.members m USING(tenant_id,board_id)
 JOIN public.dumrauf_auth_memberships u ON u.tenant_id=m.tenant_id AND u.auth_user_id=m.actor_id AND u.status='active'
 WHERE p.tenant_id=current_setting('app.tenant_id',true) AND p.board_id=b AND p.task_id=k AND p.revision=r AND m.actor_id=current_setting('app.actor_id',true)
$$;
ALTER FUNCTION dumich_tasks.people(uuid) OWNER TO dumich_results_acl;
ALTER FUNCTION dumich_tasks.submit_result(uuid,uuid,bigint,text,int,int,bytea) OWNER TO dumich_results_acl;
ALTER FUNCTION dumich_tasks.result_image(uuid,uuid,bigint) OWNER TO dumich_results_acl;
REVOKE ALL ON FUNCTION dumich_tasks.people(uuid),dumich_tasks.submit_result(uuid,uuid,bigint,text,int,int,bytea),dumich_tasks.result_image(uuid,uuid,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.people(uuid),dumich_tasks.submit_result(uuid,uuid,bigint,text,int,int,bytea),dumich_tasks.result_image(uuid,uuid,bigint) TO dumich_app_dev;
REVOKE CREATE ON SCHEMA dumich_tasks FROM dumich_results_acl;
REVOKE dumich_results_acl FROM CURRENT_USER;
COMMIT;
