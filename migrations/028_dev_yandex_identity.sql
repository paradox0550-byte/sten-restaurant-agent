BEGIN;
SET LOCAL search_path=pg_catalog;
-- Explicit identity links are provisioned by an authorized administrator, never by matching email.
CREATE SCHEMA dumich_identity;
REVOKE ALL ON SCHEMA dumich_identity FROM PUBLIC;
CREATE ROLE dumich_identity_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_identity TO dumich_identity_runtime,dumich_app_dev;
CREATE TABLE dumich_identity.oauth_attempts(
 state_hash text PRIMARY KEY CHECK(state_hash ~ '^[a-f0-9]{64}$'),
 browser_hash text NOT NULL CHECK(browser_hash ~ '^[a-f0-9]{64}$'),
 redeem_hash text NOT NULL CHECK(redeem_hash ~ '^[a-f0-9]{64}$'),
 verifier text NOT NULL CHECK(verifier ~ '^[A-Za-z0-9_-]{43}$'),
 expires_at timestamptz NOT NULL
);
CREATE TABLE dumich_identity.links(
 subject_hash text PRIMARY KEY CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 auth_user_id text NOT NULL UNIQUE CHECK(length(auth_user_id) BETWEEN 1 AND 200),
 enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE dumich_identity.exchanges(
 ticket_hash text PRIMARY KEY CHECK(ticket_hash ~ '^[a-f0-9]{64}$'),
 browser_hash text NOT NULL CHECK(browser_hash ~ '^[a-f0-9]{64}$'),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL
);
CREATE TABLE dumich_identity.sessions(
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 subject_hash text NOT NULL REFERENCES dumich_identity.links(subject_hash),
 expires_at timestamptz NOT NULL
);
CREATE TABLE dumich_identity.link_requests(
 request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subject_hash text NOT NULL UNIQUE CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['oauth_attempts','links','exchanges','sessions','link_requests'] LOOP
 EXECUTE format('ALTER TABLE dumich_identity.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE dumich_identity.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY identity_runtime ON dumich_identity.%I FOR ALL TO dumich_identity_runtime USING(true) WITH CHECK(true)',t);
 END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA dumich_identity FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,DELETE ON dumich_identity.oauth_attempts,dumich_identity.exchanges,dumich_identity.sessions TO dumich_identity_runtime;
GRANT SELECT ON dumich_identity.links TO dumich_identity_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON dumich_identity.link_requests TO dumich_identity_runtime;
CREATE FUNCTION dumich_identity.begin_attempt(s text,b text,r text,v text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 DELETE FROM dumich_identity.oauth_attempts WHERE expires_at<=now();
 IF (SELECT count(*) FROM dumich_identity.oauth_attempts)>=500 THEN RAISE EXCEPTION 'attempt capacity'; END IF;
 INSERT INTO dumich_identity.oauth_attempts VALUES(s,b,r,v,now()+interval '5 minutes');
END $$;
CREATE FUNCTION dumich_identity.consume_attempt(s text,b text) RETURNS TABLE(verifier text,expires_at timestamptz,redeem_hash text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 DELETE FROM dumich_identity.oauth_attempts a WHERE a.state_hash=s AND a.browser_hash=b AND a.expires_at>now() RETURNING a.verifier,a.expires_at,a.redeem_hash
$$;
CREATE FUNCTION dumich_identity.create_exchange(t text,b text,s text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 DELETE FROM dumich_identity.exchanges WHERE expires_at<=now();
 IF (SELECT count(*) FROM dumich_identity.exchanges)>=500 THEN RAISE EXCEPTION 'exchange capacity'; END IF;
 INSERT INTO dumich_identity.exchanges VALUES(t,b,s,now()+interval '90 seconds');
END $$;
CREATE FUNCTION dumich_identity.redeem(t text,b text,token text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s text; u text; req uuid;
BEGIN
 DELETE FROM dumich_identity.exchanges WHERE ticket_hash=t AND browser_hash=b AND expires_at>now() RETURNING subject_hash INTO s;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT auth_user_id INTO u FROM dumich_identity.links WHERE subject_hash=s AND enabled;
 IF u IS NULL THEN
 DELETE FROM dumich_identity.link_requests WHERE expires_at<=now();
 IF (SELECT count(*) FROM dumich_identity.link_requests)>=500 THEN RAISE EXCEPTION 'request capacity'; END IF;
 INSERT INTO dumich_identity.link_requests(subject_hash,expires_at) VALUES(s,now()+interval '10 minutes')
 ON CONFLICT(subject_hash) DO UPDATE SET request_id=gen_random_uuid(),expires_at=excluded.expires_at RETURNING request_id INTO req;
 RETURN jsonb_build_object('status','link_required','requestId',req);
 END IF;
 DELETE FROM dumich_identity.sessions WHERE expires_at<=now();
 IF (SELECT count(*) FROM dumich_identity.sessions)>=5000 THEN RAISE EXCEPTION 'session capacity'; END IF;
 INSERT INTO dumich_identity.sessions VALUES(token,s,now()+interval '30 minutes');
 RETURN jsonb_build_object('status','authenticated','authUserId',u);
END $$;
CREATE FUNCTION dumich_identity.resolve_session(t text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT l.auth_user_id FROM dumich_identity.sessions s JOIN dumich_identity.links l USING(subject_hash) WHERE s.token_hash=t AND s.expires_at>now() AND l.enabled
$$;
CREATE FUNCTION dumich_identity.revoke_session(t text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 DELETE FROM dumich_identity.sessions WHERE token_hash=t
$$;
DO $$ DECLARE sig text; BEGIN
 FOREACH sig IN ARRAY ARRAY['begin_attempt(text,text,text,text)','consume_attempt(text,text)','create_exchange(text,text,text)','redeem(text,text,text)','resolve_session(text)','revoke_session(text)'] LOOP
 EXECUTE 'ALTER FUNCTION dumich_identity.'||sig||' OWNER TO dumich_identity_runtime';
 EXECUTE 'REVOKE ALL ON FUNCTION dumich_identity.'||sig||' FROM PUBLIC';
 EXECUTE 'GRANT EXECUTE ON FUNCTION dumich_identity.'||sig||' TO dumich_app_dev';
 END LOOP;
END $$;
-- Administrative approval is not callable by the application runtime. The operator
-- must independently establish the intended person's control of the existing
-- account before selecting the exact request and target membership.
CREATE FUNCTION dumich_identity.approve_link(k uuid,expected_tenant text,target_user text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $
DECLARE s text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=expected_tenant AND auth_user_id=target_user AND status='active') THEN RAISE EXCEPTION 'active target membership required' USING ERRCODE='42501';END IF;
 DELETE FROM dumich_identity.link_requests WHERE request_id=k AND expires_at>now() RETURNING subject_hash INTO s;
 IF NOT FOUND THEN RAISE EXCEPTION 'pending request unavailable' USING ERRCODE='22023';END IF;
 INSERT INTO dumich_identity.links(subject_hash,auth_user_id) VALUES(s,target_user);
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(expected_tenant,'identity.yandex.link.approved',now(),session_user,'success',jsonb_build_object('requestId',k,'targetUserId',target_user,'approvalChannel','database_admin'));
END $;
REVOKE ALL ON FUNCTION dumich_identity.approve_link(uuid,text,text) FROM PUBLIC,dumich_app_dev,dumich_identity_runtime;
COMMIT;
),
 verifier text NOT NULL CHECK(verifier ~ '^[A-Za-z0-9_-]{43}$'),
 expires_at timestamptz NOT NULL
);
CREATE TABLE dumich_identity.links(
 subject_hash text PRIMARY KEY CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 auth_user_id text NOT NULL UNIQUE CHECK(length(auth_user_id) BETWEEN 1 AND 200),
 enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE dumich_identity.exchanges(
 ticket_hash text PRIMARY KEY CHECK(ticket_hash ~ '^[a-f0-9]{64}$'),
 browser_hash text NOT NULL CHECK(browser_hash ~ '^[a-f0-9]{64}$'),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL
);
CREATE TABLE dumich_identity.sessions(
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 subject_hash text NOT NULL REFERENCES dumich_identity.links(subject_hash),
 expires_at timestamptz NOT NULL
);
CREATE TABLE dumich_identity.link_requests(
 request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subject_hash text NOT NULL UNIQUE CHECK(subject_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['oauth_attempts','links','exchanges','sessions','link_requests'] LOOP
 EXECUTE format('ALTER TABLE dumich_identity.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE dumich_identity.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY identity_runtime ON dumich_identity.%I FOR ALL TO dumich_identity_runtime USING(true) WITH CHECK(true)',t);
 END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA dumich_identity FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,DELETE ON dumich_identity.oauth_attempts,dumich_identity.exchanges,dumich_identity.sessions TO dumich_identity_runtime;
GRANT SELECT ON dumich_identity.links TO dumich_identity_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON dumich_identity.link_requests TO dumich_identity_runtime;
CREATE FUNCTION dumich_identity.begin_attempt(s text,b text,v text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 DELETE FROM dumich_identity.oauth_attempts WHERE expires_at<=now();
 IF (SELECT count(*) FROM dumich_identity.oauth_attempts)>=500 THEN RAISE EXCEPTION 'attempt capacity'; END IF;
 INSERT INTO dumich_identity.oauth_attempts VALUES(s,b,v,now()+interval '5 minutes');
END $$;
CREATE FUNCTION dumich_identity.consume_attempt(s text,b text) RETURNS TABLE(verifier text,expires_at timestamptz) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 DELETE FROM dumich_identity.oauth_attempts a WHERE a.state_hash=s AND a.browser_hash=b AND a.expires_at>now() RETURNING a.verifier,a.expires_at
$$;
CREATE FUNCTION dumich_identity.create_exchange(t text,b text,s text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 DELETE FROM dumich_identity.exchanges WHERE expires_at<=now();
 IF (SELECT count(*) FROM dumich_identity.exchanges)>=500 THEN RAISE EXCEPTION 'exchange capacity'; END IF;
 INSERT INTO dumich_identity.exchanges VALUES(t,b,s,now()+interval '90 seconds');
END $$;
CREATE FUNCTION dumich_identity.redeem(t text,b text,token text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s text; u text; req uuid;
BEGIN
 DELETE FROM dumich_identity.exchanges WHERE ticket_hash=t AND browser_hash=b AND expires_at>now() RETURNING subject_hash INTO s;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT auth_user_id INTO u FROM dumich_identity.links WHERE subject_hash=s AND enabled;
 IF u IS NULL THEN
 DELETE FROM dumich_identity.link_requests WHERE expires_at<=now();
 IF (SELECT count(*) FROM dumich_identity.link_requests)>=500 THEN RAISE EXCEPTION 'request capacity'; END IF;
 INSERT INTO dumich_identity.link_requests(subject_hash,expires_at) VALUES(s,now()+interval '10 minutes')
 ON CONFLICT(subject_hash) DO UPDATE SET request_id=gen_random_uuid(),expires_at=excluded.expires_at RETURNING request_id INTO req;
 RETURN jsonb_build_object('status','link_required','requestId',req);
 END IF;
 DELETE FROM dumich_identity.sessions WHERE expires_at<=now();
 IF (SELECT count(*) FROM dumich_identity.sessions)>=5000 THEN RAISE EXCEPTION 'session capacity'; END IF;
 INSERT INTO dumich_identity.sessions VALUES(token,s,now()+interval '30 minutes');
 RETURN jsonb_build_object('status','authenticated','authUserId',u);
END $$;
CREATE FUNCTION dumich_identity.resolve_session(t text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT l.auth_user_id FROM dumich_identity.sessions s JOIN dumich_identity.links l USING(subject_hash) WHERE s.token_hash=t AND s.expires_at>now() AND l.enabled
$$;
CREATE FUNCTION dumich_identity.revoke_session(t text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 DELETE FROM dumich_identity.sessions WHERE token_hash=t
$$;
DO $$ DECLARE sig text; BEGIN
 FOREACH sig IN ARRAY ARRAY['begin_attempt(text,text,text)','consume_attempt(text,text)','create_exchange(text,text,text)','redeem(text,text,text)','resolve_session(text)','revoke_session(text)'] LOOP
 EXECUTE 'ALTER FUNCTION dumich_identity.'||sig||' OWNER TO dumich_identity_runtime';
 EXECUTE 'REVOKE ALL ON FUNCTION dumich_identity.'||sig||' FROM PUBLIC';
 EXECUTE 'GRANT EXECUTE ON FUNCTION dumich_identity.'||sig||' TO dumich_app_dev';
 END LOOP;
END $$;
COMMIT;
