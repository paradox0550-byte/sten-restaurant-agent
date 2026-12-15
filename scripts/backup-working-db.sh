#!/usr/bin/env bash
# Fixed working database, external encrypted-only storage. No schema or data writes.
set -euo pipefail
umask 077
: "${PGPASSWORD:?Missing dedicated backup password}"
: "${COO_BACKUP_RCLONE_CONFIG:?Missing private storage configuration}"
: "${GITHUB_RUN_ID:?Missing run ID}"
: "${GITHUB_RUN_ATTEMPT:?Missing run attempt}"
[[ "$GITHUB_RUN_ID" =~ ^[0-9]+$ && "$GITHUB_RUN_ATTEMPT" =~ ^[0-9]+$ ]] || exit 1
export PGHOST=ep-royal-mountain-bg0ntrfi.c-9.eu-central-1.aws.neon.tech PGPORT=5432 PGDATABASE=neondb PGUSER=dumich_backup_read
export PGSSLMODE=verify-full PGSSLROOTCERT=/etc/ssl/certs/ca-certificates.crt PGCONNECT_TIMEOUT=15 PGOPTIONS='-c default_transaction_read_only=on'
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
printf '%s' "$COO_BACKUP_RCLONE_CONFIG" > "$tmp/rclone.conf"
unset COO_BACKUP_RCLONE_CONFIG
# One dedicated Drive remote; never accept arbitrary remote commands or local backends.
python3 - "$tmp/rclone.conf" <<'PY'
import configparser, re, sys
c = configparser.ConfigParser(interpolation=None)
c.read(sys.argv[1])
assert c.sections() == ['coobackup'], 'Expected dedicated Drive remote'
r = c['coobackup']
assert r.get('type') == 'drive' and r.get('scope') == 'drive.file'
assert re.fullmatch(r'[A-Za-z0-9_-]{10,150}', r.get('root_folder_id',''))
assert r.get('token'), 'OAuth token missing'
assert set(r) <= {'type','scope','root_folder_id','token','client_id','client_secret'}, 'Unexpected remote option'
PY
# All errors from data-access commands stay in an ephemeral file; only generic errors logged.
pg=(docker run --rm -e PGHOST -e PGPORT -e PGDATABASE -e PGUSER -e PGPASSWORD -e PGSSLMODE -e PGSSLROOTCERT -e PGCONNECT_TIMEOUT -e PGOPTIONS postgres:18)
# Forced RLS must not silently filter data. Verify dedicated role and no table writes.
if ! "${pg[@]}" psql -X -At -v ON_ERROR_STOP=1 -c "
SELECT CASE WHEN current_user='dumich_backup_read'
 AND EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolbypassrls AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication)
 AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','neon_auth','dumich_business','dumich_connect','dumich_identity','dumich_org','dumich_tasks','dumich_telegram') AND (NOT has_table_privilege(current_user,c.oid,'SELECT') OR has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
 AND (SELECT count(*) FROM pg_namespace WHERE nspname IN ('public','neon_auth','dumich_business','dumich_connect','dumich_identity','dumich_org','dumich_tasks','dumich_telegram'))=8
 THEN 'ok' ELSE 'denied' END" > "$tmp/preflight" 2>"$tmp/error"; then
 echo "Backup preflight failed; no upload." >&2; exit 1
fi
grep -qx ok "$tmp/preflight" || { echo "Backup role or schema check failed; no upload." >&2; exit 1; }
name="coo-$(date -u +%Y%m%dT%H%M%SZ)-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}.dump.age"
# Include all current application schemas and managed auth logical data, not cluster globals.
# pg_dump fails rather than enabling row_security; capture and suppress diagnostic details.
if ! "${pg[@]}" pg_dump --format=custom --compress=6 --no-password \
 --schema=public --schema=neon_auth --schema=dumich_business --schema=dumich_connect \
 --schema=dumich_identity --schema=dumich_org --schema=dumich_tasks --schema=dumich_telegram \
 2>"$tmp/error" | bash scripts/backup-encrypt.sh "$tmp/$name"; then
 echo "Dump or encryption failed; no upload." >&2; exit 1
fi
unset PGPASSWORD
hash=$(sha256sum "$tmp/$name" | cut -d' ' -f1)
remote="coobackup:$name"
# No plaintext or key material is sent to Drive; never upload to Actions artifacts.
if ! rclone --config "$tmp/rclone.conf" copyto --immutable "$tmp/$name" "$remote" >"$tmp/upload" 2>&1; then
 echo "Encrypted upload failed." >&2; exit 1
fi
if ! actual=$(rclone --config "$tmp/rclone.conf" cat "$remote" 2>"$tmp/error" | sha256sum | cut -d' ' -f1); then
 echo "Remote verification failed." >&2; exit 1
fi
test "$hash" = "$actual" || { echo "Remote checksum mismatch." >&2; exit 1; }
printf '%s  %s\n' "$hash" "$name" > "$tmp/$name.sha256"
rclone --config "$tmp/rclone.conf" copyto --immutable "$tmp/$name.sha256" "$remote.sha256" >"$tmp/upload" 2>&1 || { echo "Checksum upload failed." >&2; exit 1; }
echo "Encrypted logical backup uploaded and SHA-256 verified. Restore not yet verified."
