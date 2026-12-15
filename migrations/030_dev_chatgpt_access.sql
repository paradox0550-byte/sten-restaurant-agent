BEGIN;
SET LOCAL search_path=pg_catalog;
-- Neon owner is not a permanent member of this least-privilege role.
GRANT dumich_business_writer TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA dumich_business TO dumich_business_writer;
CREATE TABLE dumich_business.chatgpt_access(
 tenant_id text NOT NULL,
 actor_id text NOT NULL,
 object_id uuid NOT NULL,
 sections text[] NOT NULL CHECK(cardinality(sections) BETWEEN 1 AND 10 AND array_position(sections,NULL) IS NULL AND sections <@ ARRAY['finance','operations','people','guests','marketing','audits','communications','tasks','documents','integrations']::text[]),
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,actor_id,object_id),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id)
);
ALTER TABLE dumich_business.chatgpt_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_business.chatgpt_access FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_business.chatgpt_access FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,UPDATE(sections,expires_at),DELETE ON dumich_business.chatgpt_access TO dumich_business_writer;
CREATE POLICY chatgpt_access_writer ON dumich_business.chatgpt_access FOR ALL TO dumich_business_writer
 USING(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true))
 WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE FUNCTION dumich_business.chatgpt_permissions() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('objectId',g.object_id,'sections',g.sections,'expiresAt',g.expires_at) ORDER BY g.object_id) FROM dumich_business.chatgpt_access g JOIN dumich_org.objects o USING(tenant_id,object_id) WHERE g.tenant_id=t AND g.actor_id=a AND g.expires_at>now() AND o.active),'[]'::jsonb);
END $$;
CREATE FUNCTION dumich_business.chatgpt_set_access(o uuid,s text[],days integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF o IS NULL OR s IS NULL OR days IS NULL OR cardinality(s)>10 OR array_position(s,NULL) IS NOT NULL OR NOT s <@ ARRAY['finance','operations','people','guests','marketing','audits','communications','tasks','documents','integrations']::text[] THEN RAISE EXCEPTION 'Invalid permissions' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=o AND (active OR cardinality(s)=0)) THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501'; END IF;
 IF cardinality(s)=0 THEN
 DELETE FROM dumich_business.chatgpt_access WHERE tenant_id=t AND actor_id=a AND object_id=o;
 ELSE
 IF days NOT IN (1,7,30) OR cardinality(s)<>(SELECT count(DISTINCT v) FROM unnest(s) v) THEN RAISE EXCEPTION 'Invalid permission duration' USING ERRCODE='22023'; END IF;
 INSERT INTO dumich_business.chatgpt_access(tenant_id,actor_id,object_id,sections,expires_at) VALUES(t,a,o,s,now()+make_interval(days=>days))
 ON CONFLICT(tenant_id,actor_id,object_id) DO UPDATE SET sections=excluded.sections,expires_at=excluded.expires_at;
 END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,CASE WHEN cardinality(s)=0 THEN 'chatgpt.access.revoke' ELSE 'chatgpt.access.grant' END,now(),a,'success',jsonb_build_object('objectId',o,'sections',s,'days',days));
END $$;
ALTER FUNCTION dumich_business.chatgpt_permissions() OWNER TO dumich_business_writer;
ALTER FUNCTION dumich_business.chatgpt_set_access(uuid,text[],integer) OWNER TO dumich_business_writer;
REVOKE ALL ON FUNCTION dumich_business.chatgpt_permissions(),dumich_business.chatgpt_set_access(uuid,text[],integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_business.chatgpt_permissions(),dumich_business.chatgpt_set_access(uuid,text[],integer) TO dumich_app_dev;
REVOKE CREATE ON SCHEMA dumich_business FROM dumich_business_writer;
REVOKE dumich_business_writer FROM CURRENT_USER;
COMMIT;
