BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE ROLE dumich_org_writer NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_org,public TO dumich_org_writer;
GRANT SELECT(tenant_id,auth_user_id,status,role) ON public.dumrauf_auth_memberships TO dumich_org_writer;
CREATE POLICY org_writer_membership ON public.dumrauf_auth_memberships FOR SELECT TO dumich_org_writer USING (tenant_id=current_setting('app.tenant_id',true) AND auth_user_id=current_setting('app.actor_id',true));
GRANT SELECT ON dumich_org.organizations,dumich_org.objects TO dumich_org_writer;
GRANT INSERT ON dumich_org.objects TO dumich_org_writer;
GRANT UPDATE(name,kind,timezone,active) ON dumich_org.objects TO dumich_org_writer;
CREATE POLICY org_writer_org ON dumich_org.organizations FOR SELECT TO dumich_org_writer USING (tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY org_writer_objects ON dumich_org.objects FOR ALL TO dumich_org_writer USING (tenant_id=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
GRANT INSERT(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) ON public.dumrauf_runtime_audit TO dumich_org_writer;
CREATE POLICY org_writer_audit ON public.dumrauf_runtime_audit FOR INSERT TO dumich_org_writer WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE FUNCTION dumich_org.save_object(k uuid,n text,typ text,tz text,enabled boolean,creating boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name=tz) THEN RAISE EXCEPTION 'Invalid timezone' USING ERRCODE='22023'; END IF;
 IF creating THEN
 INSERT INTO dumich_org.objects(tenant_id,object_id,name,kind,timezone,active) VALUES(t,k,n,typ,tz,enabled);
 ELSE
 UPDATE dumich_org.objects SET name=n,kind=typ,timezone=tz,active=enabled WHERE tenant_id=t AND object_id=k;
 IF NOT FOUND THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,CASE WHEN creating THEN 'object.create' ELSE 'object.update' END,now(),a,'success',jsonb_build_object('objectId',k));
END $$;
ALTER FUNCTION dumich_org.save_object(uuid,text,text,text,boolean,boolean) OWNER TO dumich_org_writer;
REVOKE ALL ON FUNCTION dumich_org.save_object(uuid,text,text,text,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_org.save_object(uuid,text,text,text,boolean,boolean) TO dumich_app_dev;
COMMIT;
