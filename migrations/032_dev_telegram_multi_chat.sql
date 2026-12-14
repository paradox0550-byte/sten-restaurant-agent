-- Dev only: additional authorized chats for an existing restaurant connection.
BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE TABLE dumich_connect.telegram_chat_bindings(
 tenant_id text NOT NULL, connection_id uuid NOT NULL, chat_id text NOT NULL UNIQUE CHECK(chat_id ~ '^-[0-9]{1,20}$'),
 object_id uuid NOT NULL, revision bigint NOT NULL, enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,connection_id,chat_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id),
 FOREIGN KEY(tenant_id,chat_id) REFERENCES dumich_telegram.chats(tenant_id,chat_id)
);
ALTER TABLE dumich_connect.telegram_chat_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.telegram_chat_bindings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.telegram_chat_bindings FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,UPDATE ON dumich_connect.telegram_chat_bindings TO dumich_connect_runtime;
GRANT SELECT ON dumich_connect.telegram_chat_bindings TO dumich_connect_webhook;
CREATE POLICY tg_extra_runtime ON dumich_connect.telegram_chat_bindings TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY tg_extra_webhook ON dumich_connect.telegram_chat_bindings FOR SELECT TO dumich_connect_webhook USING(true);
CREATE OR REPLACE FUNCTION dumich_connect.accept_telegram(k uuid,digest text,c text,m text,u text,d text,p text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text;
BEGIN
 SELECT w.tenant_id INTO t FROM dumich_connect.telegram_webhooks w
 JOIN dumich_connect.connections x ON x.tenant_id=w.tenant_id AND x.connection_id=w.connection_id
 JOIN dumich_org.objects o ON o.tenant_id=x.tenant_id AND o.object_id=x.object_id
 JOIN dumich_telegram.chats ch ON ch.tenant_id=x.tenant_id AND ch.chat_id=c
 WHERE w.connection_id=k AND w.secret_digest=digest AND w.state='active' AND w.revision=x.revision
 AND x.provider='telegram' AND x.enabled AND x.state='verified' AND o.active AND ch.enabled AND ch.notice_confirmed
 AND (x.external_id=c OR EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings b WHERE b.tenant_id=x.tenant_id AND b.connection_id=k AND b.chat_id=c AND b.revision=x.revision AND b.enabled AND EXISTS(SELECT 1 FROM dumich_org.objects target WHERE target.tenant_id=b.tenant_id AND target.object_id=b.object_id AND target.active)));
 IF t IS NULL THEN RETURN false; END IF;
 IF d NOT IN ('safety','engineering','kitchen','service','warehouse','people','bar') OR p NOT IN ('urgent','normal') OR m !~ '^[0-9]{1,20}$' OR u !~ '^[0-9]{1,20}$' THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 PERFORM set_config('app.tenant_id',t,true);
 INSERT INTO dumich_telegram.inbox(tenant_id,chat_id,message_id,update_id,department,priority) VALUES(t,c,m,u,d,p) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
CREATE FUNCTION dumich_connect.set_telegram_chat(k uuid,rev bigint,c text,en boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_connect.connections x JOIN dumich_org.objects o ON o.tenant_id=x.tenant_id AND o.object_id=x.object_id WHERE x.tenant_id=t AND x.connection_id=k AND x.revision=rev AND x.provider='telegram' AND x.enabled AND x.state='verified' AND o.active) THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='42501'; END IF;
 IF en AND NOT EXISTS(SELECT 1 FROM dumich_telegram.chats WHERE tenant_id=t AND chat_id=c AND enabled AND notice_confirmed) THEN RAISE EXCEPTION 'Chat unavailable' USING ERRCODE='42501'; END IF;
 IF en THEN
 INSERT INTO dumich_connect.telegram_chat_bindings(tenant_id,connection_id,chat_id,object_id,revision,enabled) SELECT t,k,c,x.object_id,rev,true FROM dumich_connect.connections x WHERE x.tenant_id=t AND x.connection_id=k
 ON CONFLICT(tenant_id,connection_id,chat_id) DO UPDATE SET revision=excluded.revision,enabled=true;
 ELSE UPDATE dumich_connect.telegram_chat_bindings SET enabled=false WHERE tenant_id=t AND connection_id=k AND chat_id=c;
 END IF;
END $$;
ALTER FUNCTION dumich_connect.set_telegram_chat(uuid,bigint,text,boolean) OWNER TO dumich_connect_runtime;
REVOKE ALL ON FUNCTION dumich_connect.set_telegram_chat(uuid,bigint,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.set_telegram_chat(uuid,bigint,text,boolean) TO dumich_app_dev;
COMMIT;
