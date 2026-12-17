BEGIN;
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $$ DECLARE c text:=repeat('1',64); i text:=repeat('2',64); j text:=repeat('3',64); r jsonb;
BEGIN
 IF has_table_privilege(current_user,'dumich_business.mcp_identity_links','SELECT') OR has_table_privilege(current_user,'dumich_business.mcp_identity_links','UPDATE') THEN RAISE EXCEPTION 'direct access';END IF;
 IF dumich_business.mcp_link_admin('status',NULL)->>'state'<>'unlinked' THEN RAISE EXCEPTION 'default deny';END IF;
 PERFORM dumich_business.mcp_link_admin('issue',c);
 IF dumich_business.mcp_link_resolve(i) IS NOT NULL THEN RAISE EXCEPTION 'pending link authorized';END IF;
 PERFORM set_config('app.tenant_id','',true),set_config('app.actor_id','',true);
 BEGIN PERFORM dumich_business.mcp_link_claim(j,i);RAISE EXCEPTION 'wrong code accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 r:=dumich_business.mcp_link_claim(c,i);
 IF r->>'state'<>'claimed' OR dumich_business.mcp_link_resolve(i) IS NOT NULL THEN RAISE EXCEPTION 'claim must not authorize';END IF;
 BEGIN PERFORM dumich_business.mcp_link_claim(c,j);RAISE EXCEPTION 'replay accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.tenant_id','tenant-b',true),set_config('app.actor_id','bob',true);
 IF dumich_business.mcp_link_admin('status',NULL)->>'state'<>'unlinked' THEN RAISE EXCEPTION 'foreign status';END IF;
 BEGIN PERFORM dumich_business.mcp_link_admin('confirm',i);RAISE EXCEPTION 'foreign confirmation';EXCEPTION WHEN serialization_failure THEN NULL;END;
 PERFORM set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
 BEGIN PERFORM dumich_business.mcp_link_admin('confirm',j);RAISE EXCEPTION 'wrong fingerprint';EXCEPTION WHEN serialization_failure THEN NULL;END;
 PERFORM dumich_business.mcp_link_admin('confirm',i);
 r:=dumich_business.mcp_link_resolve(i);
 IF r->>'id'<>'alice' OR r->>'tenantId'<>'tenant-a' OR r->>'role'<>'owner' THEN RAISE EXCEPTION 'mapping failed';END IF;
 IF dumich_business.mcp_link_resolve(j) IS NOT NULL THEN RAISE EXCEPTION 'other identity authorized';END IF;
 IF dumich_business.chatgpt_permissions()<>'[]'::jsonb THEN RAISE EXCEPTION 'pairing granted access to object';END IF;
 PERFORM dumich_business.mcp_link_admin('revoke',NULL);
 IF dumich_business.mcp_link_resolve(i) IS NOT NULL THEN RAISE EXCEPTION 'revocation failed';END IF;
END $$;
ROLLBACK;

BEGIN;
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $$ DECLARE c text:=repeat('1',64); i text:=repeat('2',64); n text:=repeat('c',32);
 ts bigint:=extract(epoch FROM now()); r jsonb;
BEGIN
 IF has_table_privilege(current_user,'dumich_business.gateway_nonces','SELECT') OR
    NOT dumich_business.consume_gateway_nonce(n,ts) OR dumich_business.consume_gateway_nonce(n,ts)
    OR dumich_business.consume_gateway_nonce(repeat('e',32),ts-90) THEN RAISE EXCEPTION 'nonce failed'; END IF;
 PERFORM dumich_business.mcp_link_admin('issue',c);
 PERFORM dumich_business.mcp_link_claim(c,i);
 BEGIN
  PERFORM dumich_business.mcp_consent('confirm',i,false,true);
  RAISE EXCEPTION 'implicit business consent';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM dumich_business.mcp_consent('confirm',i,true,false);
 r:=dumich_business.mcp_consent_resolve(i);
 IF r IS NULL OR NOT (r @> '{"businessRead":true,"telegramRead":false}') THEN RAISE EXCEPTION 'business only';END IF;
 PERFORM dumich_business.mcp_link_admin('revoke',NULL);
 IF dumich_business.mcp_consent_resolve(i) IS NOT NULL THEN RAISE EXCEPTION 'revoke failed'; END IF;
 PERFORM dumich_business.mcp_link_admin('issue',c);
 PERFORM dumich_business.mcp_link_claim(c,i);
 PERFORM dumich_business.mcp_link_admin('confirm',i);
 r:=dumich_business.mcp_consent_resolve(i);
 IF r IS NULL OR NOT (r @> '{"businessRead":false,"telegramRead":false}') THEN RAISE EXCEPTION 'stale consent';END IF;
END $$;
ROLLBACK;
