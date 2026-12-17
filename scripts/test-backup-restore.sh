#!/usr/bin/env bash
# CI only. No external credentials or network. Reuse the same schema list as the ACL suite.
set -euo pipefail
umask 077
tmp=$(mktemp -d)
docker run -d --name backup-acl --network none -e POSTGRES_PASSWORD=fixture -e POSTGRES_DB=neondb postgres:18
trap 'docker rm -fv backup-acl >/dev/null 2>&1 || true;rm -rf "$tmp"' EXIT
for i in $(seq 1 60); do
 if docker exec -e PGPASSWORD=fixture backup-acl psql -h 127.0.0.1 -U postgres -d neondb -Atc 'SELECT 1' 2>/dev/null | grep -qx 1; then break; fi
 sleep 2
done
schema_files=$(grep 'for f in tests/task-board-membership-fixture' .github/workflows/ci.yml |sed 's/^.*for f in //;s| tests/task-board-results-.*||')
(echo 'CREATE ROLE dumich_app_dev NOLOGIN NOSUPERUSER NOBYPASSRLS; CREATE SCHEMA neon_auth;';for file in $schema_files scripts/prepare-backup-role.sql;do cat "$file";echo;done) | docker exec -i backup-acl psql -U postgres -d neondb -v ON_ERROR_STOP=1
docker exec -i backup-acl psql -U postgres -d neondb -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.dumrauf_auth_memberships VALUES ('alice','tenant-a','owner','active'),('bob','tenant-b','viewer','active');
INSERT INTO public.dumrauf_runtime_audit VALUES ('tenant-a','synthetic',now(),'alice','ok','{}');
ALTER ROLE dumich_backup_read LOGIN;
SQL
preflight() {
 docker exec -i backup-acl psql -X -U dumich_backup_read -d neondb -At -v ON_ERROR_STOP=1 < scripts/backup-preflight.sql
}
test "$(preflight)" = ok
docker exec backup-acl psql -U postgres -d neondb -c 'GRANT UPDATE(status) ON public.dumrauf_auth_memberships TO dumich_backup_read'
test "$(preflight)" = denied
docker exec backup-acl psql -U postgres -d neondb -c 'REVOKE UPDATE(status) ON public.dumrauf_auth_memberships FROM dumich_backup_read'
test "$(preflight)" = ok
age-keygen -o "$tmp/key" 2>/dev/null
export COO_BACKUP_RECIPIENT="$(age-keygen -y "$tmp/key")"
set -o pipefail
docker exec backup-acl pg_dump -U dumich_backup_read -d neondb --exclude-table-data=dumich_telegram.task_replies -Fc | bash scripts/backup-encrypt.sh "$tmp/fixture.dump.age"
docker exec backup-acl createdb -U postgres restored
age -d -i "$tmp/key" "$tmp/fixture.dump.age" |docker exec -i backup-acl pg_restore -U postgres -d restored --exit-on-error
for db in neondb restored; do
 docker exec backup-acl psql -U postgres -d "$db" -Atc "select md5(string_agg(m::text,'|' order by auth_user_id)) from public.dumrauf_auth_memberships m;select count(*) from public.dumrauf_runtime_audit;select count(*) from pg_class where relforcerowsecurity;select count(*) from pg_policies where schemaname like 'dumich%'" > "$tmp/$db"
done
diff "$tmp/neondb" "$tmp/restored"
test "$(docker exec backup-acl psql -U postgres -d restored -Atc 'SELECT count(*) FROM public.dumrauf_auth_memberships')" = 2
echo 'Encrypted two-tenant backup, ACL drift rejection and isolated restore PASS'
