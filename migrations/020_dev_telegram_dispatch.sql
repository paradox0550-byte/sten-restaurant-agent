BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE ROLE dumich_telegram_dispatch NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_telegram TO dumich_telegram_dispatch;
GRANT SELECT,UPDATE ON dumich_telegram.outbox TO dumich_telegram_dispatch;
CREATE POLICY dispatch_outbox ON dumich_telegram.outbox FOR ALL TO dumich_telegram_dispatch USING (true) WITH CHECK (true);
CREATE FUNCTION dumich_telegram.claim_notification() RETURNS SETOF dumich_telegram.outbox LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 UPDATE dumich_telegram.outbox SET state='claimed',claimed_at=now() WHERE (tenant_id,id)=(SELECT tenant_id,id FROM dumich_telegram.outbox WHERE state='pending' AND available_at<=now() ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *;
$$;
CREATE FUNCTION dumich_telegram.finish_notification(t text,k uuid,s text,retry_seconds integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF s NOT IN ('sent','failed','uncertain','cancelled','retry') THEN RAISE EXCEPTION 'Invalid state'; END IF;
 UPDATE dumich_telegram.outbox SET state=CASE WHEN s='retry' THEN 'pending' ELSE s END,available_at=CASE WHEN s='retry' THEN now()+make_interval(secs=>greatest(1,least(86400,retry_seconds))) ELSE available_at END,finished_at=CASE WHEN s='retry' THEN NULL ELSE now() END WHERE tenant_id=t AND id=k AND state='claimed';
 IF NOT FOUND THEN RAISE EXCEPTION 'Claim unavailable'; END IF;
END $$;
CREATE FUNCTION dumich_telegram.expire_claims() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 UPDATE dumich_telegram.outbox SET state='uncertain',finished_at=now() WHERE state='claimed' AND claimed_at<now()-interval '10 minutes';
$$;
ALTER FUNCTION dumich_telegram.claim_notification() OWNER TO dumich_telegram_dispatch;
ALTER FUNCTION dumich_telegram.finish_notification(text,uuid,text,integer) OWNER TO dumich_telegram_dispatch;
ALTER FUNCTION dumich_telegram.expire_claims() OWNER TO dumich_telegram_dispatch;
REVOKE ALL ON FUNCTION dumich_telegram.claim_notification(),dumich_telegram.finish_notification(text,uuid,text,integer),dumich_telegram.expire_claims() FROM PUBLIC;
-- No runtime grants until dedicated scheduler identity and recipient binding are provisioned.
COMMIT;
