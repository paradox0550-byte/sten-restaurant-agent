-- Dev-only registry of external Telegram contacts. Never grants application or board access.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE dumich_connect.telegram_external_contacts (
 tenant_id text NOT NULL,
 connection_id uuid NOT NULL,
 chat_id text NOT NULL,
 username text NOT NULL CHECK(username ~ '^[a-z0-9_]{5,32}$'),
 display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 120),
 department text NOT NULL CHECK(department IN ('safety','engineering','kitchen','service','warehouse','people','bar','director')),
 telegram_user_id text CHECK(telegram_user_id ~ '^[1-9][0-9]{0,19}$'),
 verified_at timestamptz,
 enabled boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,connection_id,chat_id,username),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id),
 FOREIGN KEY(tenant_id,chat_id) REFERENCES dumich_telegram.chats(tenant_id,chat_id),
 CHECK((telegram_user_id IS NULL)=(verified_at IS NULL))
);
ALTER TABLE dumich_connect.telegram_external_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.telegram_external_contacts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.telegram_external_contacts FROM PUBLIC,dumich_app_dev,dumich_engine_worker;
-- Intentionally no application or worker policy until authenticated contact binding and callback authorization are implemented.
COMMIT;
