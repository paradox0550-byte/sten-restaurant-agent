-- REVIEWED DRAFT ONLY; separate execution approval required.
-- Independently verify project rough-cherry-52252655 / branch br-icy-union-bg1psn45.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $guard$ BEGIN
 IF current_database() <> 'neondb' OR current_user <> 'neondb_owner' OR session_user <> 'neondb_owner' THEN RAISE EXCEPTION 'Unexpected connection context'; END IF;
END $guard$;
CREATE ROLE dumich_probe_ro NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1;
ALTER ROLE dumich_probe_ro SET default_transaction_read_only = on;
ALTER ROLE dumich_probe_ro SET statement_timeout = '10s';
ALTER ROLE dumich_probe_ro SET lock_timeout = '2s';
ALTER ROLE dumich_probe_ro SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE dumich_probe_ro SET search_path = pg_catalog;
GRANT CONNECT ON DATABASE neondb TO dumich_probe_ro;
COMMENT ON ROLE dumich_probe_ro IS 'DUMICH Dev security catalog probe';
COMMIT;
