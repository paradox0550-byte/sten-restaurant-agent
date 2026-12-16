-- Owner-managed external Telegram contacts; no board membership or Telegram ID required.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE ROLE dumich_telegram_contacts_acl NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_telegram_contacts_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_connect,dumich_telegram TO dumich_telegram_contacts_acl;
GRANT CREATE ON SCHEMA dumich_connect TO dumich_telegram_contacts_acl;
GRANT SELECT(tenant_id,auth_user_id,status,role) ON public.dumrauf_auth_memberships TO dumich_telegram_contacts_acl;
GRANT SELECT(tenant_id,connection_id,provider,enabled,state,revision) ON dumich_connect.connections TO dumich_telegram_contacts_acl;
GRANT SELECT(tenant_id,connection_id,chat_id,revision,enabled) ON dumich_connect.telegram_chat_bindings TO dumich_telegram_contacts_acl;
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_telegram_contacts_acl;
GRANT SELECT,INSERT,UPDATE ON dumich_connect.telegram_external_contacts TO dumich_telegram_contacts_acl;
CREATE POLICY external_contacts_membership_read ON public.dumrauf_auth_memberships FOR SELECT TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY external_contacts_connection_read ON dumich_connect.connections FOR SELECT TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY external_contacts_binding_read ON dumich_connect.telegram_chat_bindings FOR SELECT TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY external_contacts_chat_read ON dumich_telegram.chats FOR SELECT TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY external_contacts_owner ON dumich_connect.telegram_external_contacts TO dumich_telegram_contacts_acl USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_connect.manage_external_contacts(op text,c uuid DEFAULT NULL,ch text DEFAULT NULL,nick text DEFAULT NULL,label text DEFAULT NULL,dept text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships m WHERE m.tenant_id=t AND m.auth_user_id=a AND m.status='active' AND m.role='owner') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF op='list' THEN
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.username,x.chat_id),'[]'::jsonb) FROM (SELECT e.connection_id,e.chat_id,e.username,e.display_name,e.department,e.enabled,e.verified_at FROM dumich_connect.telegram_external_contacts e WHERE e.tenant_id=t LIMIT 500) x);
 END IF;
 nick:=lower(ltrim(btrim(nick),'@'));
 IF c IS NULL OR ch IS NULL OR nick IS NULL OR nick !~ '^[a-z0-9_]{5,32}$' THEN RAISE EXCEPTION 'Invalid contact' USING ERRCODE='22023'; END IF;
 IF op='disable' THEN
  UPDATE dumich_connect.telegram_external_contacts e SET enabled=false WHERE e.tenant_id=t AND e.connection_id=c AND e.chat_id=ch AND e.username=nick RETURNING to_jsonb(e)-'telegram_user_id'-'tenant_id' INTO result;
 ELSIF op='save' THEN
  IF label IS NULL OR length(btrim(label)) NOT BETWEEN 1 AND 120 OR dept IS NULL OR dept NOT IN ('safety','engineering','kitchen','service','warehouse','people','bar','director') THEN RAISE EXCEPTION 'Invalid contact' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS(SELECT 1 FROM dumich_connect.connections x JOIN dumich_connect.telegram_chat_bindings b ON b.tenant_id=x.tenant_id AND b.connection_id=x.connection_id AND b.revision=x.revision JOIN dumich_telegram.chats g ON g.tenant_id=b.tenant_id AND g.chat_id=b.chat_id WHERE x.tenant_id=t AND x.connection_id=c AND x.provider='telegram' AND x.enabled AND x.state='verified' AND b.chat_id=ch AND b.enabled AND g.enabled AND g.notice_confirmed) THEN RAISE EXCEPTION 'Chat unavailable' USING ERRCODE='42501'; END IF;
  INSERT INTO dumich_connect.telegram_external_contacts AS e(tenant_id,connection_id,chat_id,username,display_name,department) VALUES(t,c,ch,nick,btrim(label),dept)
  ON CONFLICT(tenant_id,connection_id,chat_id,username) DO UPDATE SET display_name=EXCLUDED.display_name,department=EXCLUDED.department,enabled=true
  RETURNING to_jsonb(e)-'telegram_user_id'-'tenant_id' INTO result;
 ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023';
 END IF;
 RETURN result;
END $fn$;
ALTER FUNCTION dumich_connect.manage_external_contacts(text,uuid,text,text,text,text) OWNER TO dumich_telegram_contacts_acl;
SET LOCAL ROLE dumich_telegram_contacts_acl;
REVOKE ALL ON FUNCTION dumich_connect.manage_external_contacts(text,uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.manage_external_contacts(text,uuid,text,text,text,text) TO dumich_app_dev;
RESET ROLE;
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_telegram_contacts_acl;
REVOKE dumich_telegram_contacts_acl FROM CURRENT_USER;
COMMIT;
