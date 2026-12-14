-- Keep an active webhook only across a successful verification of the
-- unchanged, already enabled Telegram connection. No new grants or sends.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE FUNCTION dumich_connect.keep_verified_telegram_webhook() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE dumich_connect.telegram_webhooks
 SET revision=NEW.revision,updated_at=now()
 WHERE tenant_id=OLD.tenant_id AND connection_id=OLD.connection_id
 AND revision=OLD.revision AND state='active';
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION dumich_connect.keep_verified_telegram_webhook() FROM PUBLIC;
CREATE TRIGGER keep_verified_telegram_webhook
AFTER UPDATE OF checked_at ON dumich_connect.connections
FOR EACH ROW WHEN (
 OLD.provider='telegram' AND NEW.provider=OLD.provider
 AND OLD.enabled AND NEW.enabled AND OLD.state='verified' AND NEW.state='verified'
 AND NEW.checked_at IS NOT NULL AND NEW.checked_at IS DISTINCT FROM OLD.checked_at
 AND NEW.revision=OLD.revision+1
 AND NEW.tenant_id=OLD.tenant_id AND NEW.connection_id=OLD.connection_id
 AND NEW.object_id=OLD.object_id AND NEW.external_id=OLD.external_id
 AND NEW.settings=OLD.settings AND NEW.label=OLD.label
 AND NEW.health->>'permission'='bot_chat_membership'
 AND NEW.health->>'authorization'='accepted'
 AND NEW.health->>'mapping'='chat_membership_confirmed'
) EXECUTE FUNCTION dumich_connect.keep_verified_telegram_webhook();
COMMIT;
