-- Candidate read-only ACL; writes remain closed pending transactional functions.
BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE ROLE dumich_board_acl NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_tasks TO dumich_board_acl,dumich_app_dev;
GRANT SELECT ON dumich_tasks.members TO dumich_board_acl;
CREATE POLICY acl_lookup ON dumich_tasks.members FOR SELECT TO dumich_board_acl USING (tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE FUNCTION dumich_tasks.board_role(t text,b uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $$ SELECT role FROM dumich_tasks.members WHERE tenant_id=t AND board_id=b AND actor_id=current_setting('app.actor_id',true) AND t=current_setting('app.tenant_id',true) $$;
ALTER FUNCTION dumich_tasks.board_role(text,uuid) OWNER TO dumich_board_acl;
REVOKE ALL ON FUNCTION dumich_tasks.board_role(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.board_role(text,uuid) TO dumich_app_dev;
GRANT SELECT ON dumich_tasks.boards,dumich_tasks.members,dumich_tasks.tasks TO dumich_app_dev;
CREATE POLICY board_read ON dumich_tasks.boards FOR SELECT TO dumich_app_dev USING (dumich_tasks.board_role(tenant_id,board_id) IS NOT NULL);
CREATE POLICY member_read ON dumich_tasks.members FOR SELECT TO dumich_app_dev USING (dumich_tasks.board_role(tenant_id,board_id) IS NOT NULL);
CREATE POLICY task_read ON dumich_tasks.tasks FOR SELECT TO dumich_app_dev USING (dumich_tasks.board_role(tenant_id,board_id) IS NOT NULL);
COMMIT;
