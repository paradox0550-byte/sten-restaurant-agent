BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE TABLE dumich_org.companies(
 tenant_id text NOT NULL REFERENCES dumich_org.organizations(tenant_id),
 company_id uuid NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 200),
 PRIMARY KEY(tenant_id,company_id),
 UNIQUE(tenant_id,name)
);
ALTER TABLE dumich_org.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_org.companies FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_org.companies FROM PUBLIC,dumich_app_dev;
GRANT SELECT ON dumich_org.companies TO dumich_app_dev;
GRANT SELECT,INSERT,UPDATE(name) ON dumich_org.companies TO dumich_org_writer;
CREATE POLICY company_read ON dumich_org.companies FOR SELECT TO dumich_app_dev USING (tenant_id=current_setting('app.tenant_id',true) AND EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships a WHERE a.tenant_id=companies.tenant_id AND a.auth_user_id=current_setting('app.actor_id',true) AND a.status='active' AND a.role IN ('owner','admin')));
CREATE POLICY company_writer ON dumich_org.companies FOR ALL TO dumich_org_writer USING (tenant_id=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
ALTER TABLE dumich_org.objects ADD COLUMN company_id uuid;
ALTER TABLE dumich_org.objects ADD CONSTRAINT object_company_fk FOREIGN KEY(tenant_id,company_id) REFERENCES dumich_org.companies(tenant_id,company_id);
GRANT UPDATE(company_id) ON dumich_org.objects TO dumich_org_writer;
CREATE FUNCTION dumich_org.save_company(k uuid,n text,creating boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF creating THEN INSERT INTO dumich_org.companies(tenant_id,company_id,name) VALUES(t,k,btrim(n));
 ELSE UPDATE dumich_org.companies SET name=btrim(n) WHERE tenant_id=t AND company_id=k; IF NOT FOUND THEN RAISE EXCEPTION 'Company unavailable' USING ERRCODE='42501';END IF; END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,CASE WHEN creating THEN 'company.create' ELSE 'company.update' END,now(),a,'success',jsonb_build_object('companyId',k));
END $$;
ALTER FUNCTION dumich_org.save_company(uuid,text,boolean) OWNER TO dumich_org_writer;
REVOKE ALL ON FUNCTION dumich_org.save_company(uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_org.save_company(uuid,text,boolean) TO dumich_app_dev;
CREATE FUNCTION dumich_org.assign_company(k uuid,company uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF company IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dumich_org.companies WHERE tenant_id=t AND company_id=company) THEN RAISE EXCEPTION 'Company unavailable' USING ERRCODE='42501';END IF;
 UPDATE dumich_org.objects SET company_id=company WHERE tenant_id=t AND object_id=k;
 IF NOT FOUND THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501';END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'object.company.assign',now(),a,'success',jsonb_build_object('objectId',k,'companyId',company));
END $$;
ALTER FUNCTION dumich_org.assign_company(uuid,uuid) OWNER TO dumich_org_writer;
REVOKE ALL ON FUNCTION dumich_org.assign_company(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_org.assign_company(uuid,uuid) TO dumich_app_dev;
COMMIT;
