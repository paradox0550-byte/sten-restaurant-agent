-- Additive, Dev only. No implicit consent for existing or renewed links.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog;
-- Managed PG may give the existing administrator ADMIN but not SET.
-- Temporary ownership transfer only inside this transaction, as in 044.
DO $$ BEGIN
 PERFORM set_config('app.restore_set','unchanged',true);
 IF NOT pg_has_role(current_user,'dumich_mcp_link_acl','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE roleid='dumich_mcp_link_acl'::regrole AND member=current_user::regrole AND admin_option)
   THEN RAISE EXCEPTION 'role administration required'; END IF;
  PERFORM set_config('app.restore_set',CASE WHEN EXISTS(
   SELECT FROM pg_auth_members WHERE roleid='dumich_mcp_link_acl'::regrole AND member=current_user::regrole AND grantor=current_user::regrole
  ) THEN 'disable' ELSE 'remove' END,true);
  IF current_setting('app.restore_set')='remove' THEN
   GRANT dumich_mcp_link_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  ELSE
   GRANT dumich_mcp_link_acl TO CURRENT_USER WITH SET TRUE;
  END IF;
 END IF;
 PERFORM set_config('app.restore_create',has_schema_privilege('dumich_mcp_link_acl','dumich_business','CREATE')::text,true);
END $$;
GRANT CREATE ON SCHEMA dumich_business TO dumich_mcp_link_acl;
ALTER TABLE dumich_business.mcp_identity_links
 ADD COLUMN business_until timestamptz,
 ADD COLUMN telegram_until timestamptz,
 ADD CHECK (telegram_until IS NULL OR (business_until IS NOT NULL AND telegram_until<=business_until));
GRANT UPDATE(business_until,telegram_until) ON dumich_business.mcp_identity_links TO dumich_mcp_link_acl;

CREATE FUNCTION dumich_business.mcp_consent(op text,fingerprint text,business boolean,telegram boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
 r jsonb; b boolean; g boolean;
BEGIN
 IF op NOT IN ('confirm','status') OR op IS NULL OR
    (op='confirm' AND (business IS NOT TRUE OR telegram IS NULL)) THEN
  RAISE EXCEPTION 'explicit consent required' USING ERRCODE='22023';
 END IF;
 -- Current membership, precise fingerprint, advisory lock and audit from 044.
 r:=dumich_business.mcp_link_admin(op,fingerprint);
 IF op='confirm' THEN
  UPDATE dumich_business.mcp_identity_links SET business_until=expires_at,
   telegram_until=CASE WHEN telegram THEN expires_at END
   WHERE tenant_id=t AND actor_id=a AND state='active' AND identity_digest=fingerprint;
  IF NOT FOUND THEN RAISE EXCEPTION 'link changed' USING ERRCODE='40001'; END IF;
  INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata)
   VALUES(t,'chatgpt.link.consent',clock_timestamp(),a,'success',
    jsonb_build_object('businessRead',business,'telegramRead',telegram,'until',r->>'expiresAt'));
 END IF;
 SELECT business_until=expires_at,telegram_until=expires_at INTO b,g
  FROM dumich_business.mcp_identity_links WHERE tenant_id=t AND actor_id=a
   AND state='active' AND expires_at>clock_timestamp();
 RETURN r||jsonb_build_object('businessRead',b IS TRUE,'telegramRead',g IS TRUE);
END $$;

CREATE FUNCTION dumich_business.mcp_consent_resolve(fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor jsonb:=dumich_business.mcp_link_resolve(fingerprint);
BEGIN
 IF actor IS NULL THEN RETURN NULL; END IF;
 RETURN (SELECT actor||jsonb_build_object('businessRead',business_until=expires_at IS TRUE,
   'telegramRead',telegram_until=expires_at IS TRUE)
  FROM dumich_business.mcp_identity_links WHERE identity_digest=fingerprint
   AND tenant_id=actor->>'tenantId' AND actor_id=actor->>'id'
   AND state='active' AND expires_at>clock_timestamp());
END $$;

-- Nonces contain no identity or content. Uniqueness serializes racing workers.
CREATE TABLE dumich_business.gateway_nonces(nonce text PRIMARY KEY CHECK(nonce ~ '^[0-9a-f]{32}$'),
 expires_at timestamptz NOT NULL);
CREATE INDEX gateway_expiry ON dumich_business.gateway_nonces(expires_at);
ALTER TABLE dumich_business.gateway_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_business.gateway_nonces FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_business.gateway_nonces FROM PUBLIC,dumich_app_dev;
GRANT SELECT,DELETE,INSERT ON dumich_business.gateway_nonces TO dumich_mcp_link_acl;
CREATE POLICY gateway_use ON dumich_business.gateway_nonces TO dumich_mcp_link_acl
 USING(true) WITH CHECK(true);
CREATE FUNCTION dumich_business.consume_gateway_nonce(n text,ts bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE at_time timestamptz:=clock_timestamp();
BEGIN
 IF ts IS NULL OR abs(extract(epoch from at_time)-ts)>31 OR n IS NULL OR n !~ '^[0-9a-f]{32}$' THEN RETURN false; END IF;
 DELETE FROM dumich_business.gateway_nonces WHERE expires_at<at_time;
 INSERT INTO dumich_business.gateway_nonces VALUES(n,at_time+interval '2 minutes') ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION dumich_business.mcp_consent(text,text,boolean,boolean),dumich_business.mcp_consent_resolve(text),dumich_business.consume_gateway_nonce(text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_business.mcp_consent(text,text,boolean,boolean),dumich_business.mcp_consent_resolve(text),dumich_business.consume_gateway_nonce(text,bigint) TO dumich_app_dev;
ALTER FUNCTION dumich_business.mcp_consent(text,text,boolean,boolean) OWNER TO dumich_mcp_link_acl;
ALTER FUNCTION dumich_business.mcp_consent_resolve(text) OWNER TO dumich_mcp_link_acl;
ALTER FUNCTION dumich_business.consume_gateway_nonce(text,bigint) OWNER TO dumich_mcp_link_acl;
DO $$ BEGIN
 IF NOT current_setting('app.restore_create')::boolean THEN
  REVOKE CREATE ON SCHEMA dumich_business FROM dumich_mcp_link_acl;
 END IF;
 IF current_setting('app.restore_set')='disable' THEN
  GRANT dumich_mcp_link_acl TO CURRENT_USER WITH SET FALSE;
 ELSIF current_setting('app.restore_set')='remove' THEN
  REVOKE dumich_mcp_link_acl FROM CURRENT_USER;
 END IF;
END $$;
COMMIT;
