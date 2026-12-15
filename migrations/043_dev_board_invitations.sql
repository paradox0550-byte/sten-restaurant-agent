-- Internal invitations only. Creating an organization membership stays outside this flow.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE ROLE dumich_invite_acl NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_invite_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_tasks TO dumich_invite_acl;
GRANT CREATE ON SCHEMA dumich_tasks TO dumich_invite_acl;
CREATE TABLE dumich_tasks.invitations(
 tenant_id text NOT NULL, board_id uuid NOT NULL, recipient text NOT NULL, issuer text NOT NULL, object_id uuid,
 requested_role text NOT NULL CHECK(requested_role IN ('viewer','editor')),
 token uuid NOT NULL DEFAULT gen_random_uuid(), expires timestamptz NOT NULL,
 accepted boolean NOT NULL DEFAULT false, PRIMARY KEY(tenant_id,board_id,recipient), UNIQUE(token),
 FOREIGN KEY(tenant_id,board_id) REFERENCES dumich_tasks.boards,
 CHECK(issuer<>recipient)
);
ALTER TABLE dumich_tasks.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_tasks.invitations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_tasks.invitations FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,DELETE,UPDATE ON dumich_tasks.invitations TO dumich_invite_acl;
GRANT SELECT(tenant_id,actor_id,board_id,role) ON dumich_tasks.members TO dumich_invite_acl;
GRANT SELECT(tenant_id,board_id,object_id,title) ON dumich_tasks.boards TO dumich_invite_acl;
GRANT SELECT(tenant_id,auth_user_id,status,role) ON public.dumrauf_auth_memberships TO dumich_invite_acl;
DO $$
DECLARE tab regclass;
BEGIN
 FOREACH tab IN ARRAY ARRAY['public.dumrauf_auth_memberships','dumich_tasks.boards','dumich_tasks.members','dumich_tasks.invitations']::regclass[] LOOP
  EXECUTE format('CREATE POLICY invite_read ON %s FOR SELECT TO dumich_invite_acl USING (tenant_id=current_setting(''app.tenant_id'',true))',tab);
 END LOOP;
END $$;
CREATE POLICY invite_writes ON dumich_tasks.invitations TO dumich_invite_acl USING (tenant_id=current_setting('app.tenant_id',true) AND current_setting('app.actor_id',true) IN (issuer,recipient)) WITH CHECK (tenant_id=current_setting('app.tenant_id',true) AND current_setting('app.actor_id',true) IN (issuer,recipient));
CREATE FUNCTION dumich_tasks.invitation(op text,b uuid,target text,desired text,nonce uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); i dumich_tasks.invitations; o uuid; admin boolean;
BEGIN
 SELECT role IN ('owner','admin') INTO admin FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active';
 IF admin IS NULL THEN RAISE EXCEPTION 'inactive' USING ERRCODE='42501'; END IF;
 IF op='list' THEN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('token',v.token,'board',d.title,'role',v.requested_role,'expires',v.expires,'outgoing',v.issuer=a,'accepted',v.accepted,'recipient',CASE WHEN v.issuer=a THEN v.recipient END) ORDER BY v.expires),'[]'::jsonb)
   FROM dumich_tasks.invitations v JOIN dumich_tasks.boards d USING(tenant_id,board_id)
   JOIN dumich_tasks.members m ON m.tenant_id=t AND m.board_id=d.board_id AND m.actor_id=v.issuer AND m.role='owner'
   JOIN public.dumrauf_auth_memberships u ON u.tenant_id=t AND u.auth_user_id=v.issuer AND u.role IN ('owner','admin') AND u.status='active'
   WHERE v.tenant_id=t AND (v.recipient=a OR (v.issuer=a AND admin)) AND v.expires>clock_timestamp() AND v.object_id IS NOT DISTINCT FROM d.object_id);
 END IF;
 IF op='issue' AND admin AND desired IN ('editor','viewer') AND target<>a THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||b::text,0));
  SELECT d.object_id INTO o FROM dumich_tasks.boards d JOIN dumich_tasks.members m USING(tenant_id,board_id)
   WHERE d.tenant_id=t AND d.board_id=b AND m.actor_id=a AND m.role='owner';
  IF FOUND AND EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=target AND status='active')
   AND NOT EXISTS(SELECT 1 FROM dumich_tasks.members WHERE tenant_id=t AND board_id=b AND actor_id=target)
   AND (SELECT count(*) FROM dumich_tasks.members WHERE tenant_id=t AND board_id=b)<5 THEN
   DELETE FROM dumich_tasks.invitations WHERE tenant_id=t AND board_id=b AND recipient=target AND expires<=clock_timestamp();
   INSERT INTO dumich_tasks.invitations(tenant_id,board_id,issuer,recipient,requested_role,object_id,expires)
    VALUES(t,b,a,target,desired,o,clock_timestamp()+interval '24 hours') ON CONFLICT DO NOTHING;
   IF FOUND THEN RETURN '{"state":"pending"}'; END IF;
  END IF;
 ELSIF nonce IS NOT NULL AND op IN ('cancel','accept','confirm') THEN
  SELECT * INTO i FROM dumich_tasks.invitations WHERE token=nonce AND tenant_id=t AND a IN (issuer,recipient) AND expires>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable' USING ERRCODE='42501'; END IF;
  IF op='cancel' THEN
   DELETE FROM dumich_tasks.invitations WHERE token=nonce;
   RETURN '{"state":"cancelled"}';
  END IF;
  IF EXISTS(SELECT 1 FROM dumich_tasks.boards d JOIN dumich_tasks.members m USING(tenant_id,board_id)
   JOIN public.dumrauf_auth_memberships u ON u.tenant_id=t AND u.auth_user_id=m.actor_id AND u.role IN ('owner','admin') AND u.status='active'
   WHERE d.tenant_id=t AND d.board_id=i.board_id AND m.actor_id=i.issuer AND m.role='owner' AND d.object_id IS NOT DISTINCT FROM i.object_id) THEN
   IF op='accept' AND a=i.recipient AND NOT i.accepted THEN
    UPDATE dumich_tasks.invitations SET accepted=true,token=gen_random_uuid() WHERE token=nonce;
    RETURN '{"state":"accepted"}';
   ELSIF op='confirm' AND a=i.issuer AND admin AND i.accepted THEN
    -- Caller uses manage_member in this same transaction. No impersonation.
    DELETE FROM dumich_tasks.invitations WHERE token=nonce;
    RETURN jsonb_build_object('boardId',i.board_id,'actorId',i.recipient,'role',i.requested_role);
   END IF;
  END IF;
 END IF;
 RAISE EXCEPTION 'unavailable' USING ERRCODE='42501';
END $$;
ALTER FUNCTION dumich_tasks.invitation(text,uuid,text,text,uuid) OWNER TO dumich_invite_acl;
REVOKE ALL ON FUNCTION dumich_tasks.invitation(text,uuid,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.invitation(text,uuid,text,text,uuid) TO dumich_app_dev;
REVOKE CREATE ON SCHEMA dumich_tasks FROM dumich_invite_acl;
REVOKE dumich_invite_acl FROM CURRENT_USER;
COMMIT;
