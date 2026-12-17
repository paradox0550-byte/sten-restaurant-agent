-- Dev only. Explicit dual-account pairing, separate from object/section read grants.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog;
CREATE ROLE dumich_mcp_link_acl NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_mcp_link_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_business TO dumich_mcp_link_acl;
GRANT CREATE ON SCHEMA dumich_business TO dumich_mcp_link_acl;
CREATE TABLE dumich_business.mcp_identity_links(
 tenant_id text NOT NULL,actor_id text NOT NULL,
 code_digest text UNIQUE CHECK(code_digest ~ '^[0-9a-f]{64}$'),
 identity_digest text UNIQUE CHECK(identity_digest ~ '^[0-9a-f]{64}$'),
 state text NOT NULL CHECK(state IN ('pending','claimed','active')),
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,actor_id),
 CHECK((state='pending' AND code_digest IS NOT NULL AND identity_digest IS NULL) OR
       (state='claimed' AND code_digest IS NOT NULL AND identity_digest IS NOT NULL) OR
       (state='active' AND code_digest IS NULL AND identity_digest IS NOT NULL))
);
ALTER TABLE dumich_business.mcp_identity_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_business.mcp_identity_links FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_business.mcp_identity_links FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,DELETE ON dumich_business.mcp_identity_links TO dumich_mcp_link_acl;
GRANT UPDATE(code_digest,identity_digest,state,expires_at) ON dumich_business.mcp_identity_links TO dumich_mcp_link_acl;
GRANT SELECT(tenant_id,auth_user_id,status,role) ON public.dumrauf_auth_memberships TO dumich_mcp_link_acl;
GRANT INSERT(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) ON public.dumrauf_runtime_audit TO dumich_mcp_link_acl;
CREATE POLICY mcp_link_own ON dumich_business.mcp_identity_links TO dumich_mcp_link_acl
 USING(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true))
 WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE POLICY mcp_link_code_read ON dumich_business.mcp_identity_links FOR SELECT TO dumich_mcp_link_acl
 USING(code_digest=NULLIF(current_setting('app.mcp_pair_digest',true),'') AND state='pending' AND expires_at>statement_timestamp());
CREATE POLICY mcp_link_identity_read ON dumich_business.mcp_identity_links FOR SELECT TO dumich_mcp_link_acl
 USING(identity_digest=NULLIF(current_setting('app.mcp_identity_digest',true),'') AND state='active' AND expires_at>statement_timestamp());
CREATE POLICY mcp_link_membership ON public.dumrauf_auth_memberships FOR SELECT TO dumich_mcp_link_acl
 USING(tenant_id=current_setting('app.tenant_id',true) AND auth_user_id=current_setting('app.actor_id',true));
CREATE POLICY mcp_link_audit ON public.dumrauf_runtime_audit FOR INSERT TO dumich_mcp_link_acl
 WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE FUNCTION dumich_business.mcp_link_admin(op text,digest text DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); r dumich_business.mcp_identity_links;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mcp-link:'||t||':'||a,0));
 SELECT * INTO r FROM dumich_business.mcp_identity_links WHERE tenant_id=t AND actor_id=a;
 IF op='status' THEN
  IF r.state IS NULL OR r.expires_at<=clock_timestamp() THEN RETURN '{"state":"unlinked"}';END IF;
  RETURN jsonb_build_object('state',r.state,'expiresAt',r.expires_at,'fingerprint',r.identity_digest);
 ELSIF op='issue' AND digest ~ '^[0-9a-f]{64}$' THEN
  IF r.state IN ('active','claimed') AND r.expires_at>clock_timestamp() THEN RAISE EXCEPTION 'revoke existing link first' USING ERRCODE='40001';END IF;
  INSERT INTO dumich_business.mcp_identity_links(tenant_id,actor_id,code_digest,state,expires_at)
  VALUES(t,a,digest,'pending',clock_timestamp()+interval '10 minutes')
  ON CONFLICT(tenant_id,actor_id) DO UPDATE SET code_digest=excluded.code_digest,identity_digest=NULL,state='pending',expires_at=excluded.expires_at;
 ELSIF op='confirm' AND digest ~ '^[0-9a-f]{64}$' THEN
  UPDATE dumich_business.mcp_identity_links SET code_digest=NULL,state='active',expires_at=clock_timestamp()+interval '30 days'
   WHERE tenant_id=t AND actor_id=a AND state='claimed' AND identity_digest=digest AND expires_at>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'link unavailable' USING ERRCODE='40001';END IF;
 ELSIF op='revoke' AND digest IS NULL THEN
  DELETE FROM dumich_business.mcp_identity_links WHERE tenant_id=t AND actor_id=a;
 ELSE RAISE EXCEPTION 'invalid action' USING ERRCODE='22023';END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata)
 VALUES(t,'chatgpt.link.'||op,clock_timestamp(),a,'success','{}'::jsonb);
 RETURN dumich_business.mcp_link_admin('status',NULL);
END $$;
CREATE FUNCTION dumich_business.mcp_link_claim(code text,identity text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r dumich_business.mcp_identity_links;
BEGIN
 IF code IS NULL OR identity IS NULL OR code !~ '^[0-9a-f]{64}$' OR identity !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid link' USING ERRCODE='22023';END IF;
 PERFORM set_config('app.mcp_pair_digest',code,true);
 SELECT * INTO r FROM dumich_business.mcp_identity_links WHERE code_digest=code AND state='pending' AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'link unavailable' USING ERRCODE='42501';END IF;
 PERFORM set_config('app.tenant_id',r.tenant_id,true),set_config('app.actor_id',r.actor_id,true);
 PERFORM pg_advisory_xact_lock(hashtextextended('mcp-link:'||r.tenant_id||':'||r.actor_id,0));
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=r.tenant_id AND auth_user_id=r.actor_id AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'link unavailable' USING ERRCODE='42501';END IF;
 UPDATE dumich_business.mcp_identity_links SET identity_digest=identity,state='claimed'
 WHERE tenant_id=r.tenant_id AND actor_id=r.actor_id AND code_digest=code AND state='pending' AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'link unavailable' USING ERRCODE='42501';END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata)
 VALUES(r.tenant_id,'chatgpt.link.claim',clock_timestamp(),r.actor_id,'success','{}'::jsonb);
 RETURN jsonb_build_object('state','claimed','fingerprint',identity);
END $$;
CREATE FUNCTION dumich_business.mcp_link_resolve(identity text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r dumich_business.mcp_identity_links; membership text;
BEGIN
 IF identity IS NULL OR identity !~ '^[0-9a-f]{64}$' THEN RETURN NULL;END IF;
 PERFORM set_config('app.mcp_identity_digest',identity,true);
 SELECT * INTO r FROM dumich_business.mcp_identity_links WHERE identity_digest=identity AND state='active' AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM set_config('app.tenant_id',r.tenant_id,true),set_config('app.actor_id',r.actor_id,true);
 SELECT role INTO membership FROM public.dumrauf_auth_memberships WHERE tenant_id=r.tenant_id AND auth_user_id=r.actor_id AND status='active' AND role IN ('owner','admin');
 IF membership IS NULL THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('id',r.actor_id,'tenantId',r.tenant_id,'role',membership);
END $$;
ALTER FUNCTION dumich_business.mcp_link_admin(text,text) OWNER TO dumich_mcp_link_acl;
ALTER FUNCTION dumich_business.mcp_link_claim(text,text) OWNER TO dumich_mcp_link_acl;
ALTER FUNCTION dumich_business.mcp_link_resolve(text) OWNER TO dumich_mcp_link_acl;
REVOKE ALL ON FUNCTION dumich_business.mcp_link_admin(text,text),dumich_business.mcp_link_claim(text,text),dumich_business.mcp_link_resolve(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_business.mcp_link_admin(text,text),dumich_business.mcp_link_claim(text,text),dumich_business.mcp_link_resolve(text) TO dumich_app_dev;
REVOKE CREATE ON SCHEMA dumich_business FROM dumich_mcp_link_acl;
REVOKE dumich_mcp_link_acl FROM CURRENT_USER;
COMMIT;
