-- Candidate only; do not apply without Dev database and role verification.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$ BEGIN
 IF current_database()<>'neondb' OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='dumich_app_dev' AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Unexpected database or role'; END IF;
END $$;
CREATE SCHEMA dumich_tasks;
REVOKE ALL ON SCHEMA dumich_tasks FROM PUBLIC;
CREATE TABLE dumich_tasks.boards (
 tenant_id text NOT NULL, board_id uuid NOT NULL, title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,board_id)
);
-- Five unique slots enforce the cap even with concurrent inserts.
CREATE TABLE dumich_tasks.members (
 tenant_id text NOT NULL, board_id uuid NOT NULL, actor_id text NOT NULL CHECK(length(btrim(actor_id))>0),
 slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 5),
 role text NOT NULL CHECK(role IN ('owner','editor','viewer')),
 PRIMARY KEY(tenant_id,board_id,actor_id), UNIQUE(tenant_id,board_id,slot),
 FOREIGN KEY(tenant_id,board_id) REFERENCES dumich_tasks.boards,
 CHECK((slot=1)=(role='owner'))
);
CREATE TABLE dumich_tasks.tasks (
 tenant_id text NOT NULL, board_id uuid NOT NULL, task_id uuid NOT NULL,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 500),
 status text NOT NULL DEFAULT 'new' CHECK(status IN ('new','in_progress','review','done')),
 assignee_id text, due_at timestamptz, revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,board_id,task_id),
 FOREIGN KEY(tenant_id,board_id) REFERENCES dumich_tasks.boards,
 FOREIGN KEY(tenant_id,board_id,assignee_id) REFERENCES dumich_tasks.members(tenant_id,board_id,actor_id)
);
-- No runtime write grants until trusted actor-bound repository and audit are tested.
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['boards','members','tasks'] LOOP
 EXECUTE format('ALTER TABLE dumich_tasks.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE dumich_tasks.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON dumich_tasks.%I FROM PUBLIC,dumich_app_dev',t);
 END LOOP;
END $$;
COMMIT;
