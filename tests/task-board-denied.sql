-- Negative tests against the closed-by-default runtime boundary.
BEGIN;
INSERT INTO dumich_tasks.boards(tenant_id,board_id,title) VALUES
 ('tenant-a','00000000-0000-4000-8000-000000000001','A'),
 ('tenant-b','00000000-0000-4000-8000-000000000002','B');
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','actor-a',true);
DO $$ BEGIN
 BEGIN
  PERFORM * FROM dumich_tasks.boards;
  RAISE EXCEPTION 'Runtime read unexpectedly allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role)
  VALUES('tenant-b','00000000-0000-4000-8000-000000000002','actor-a',1,'owner');
  RAISE EXCEPTION 'Cross tenant write unexpectedly allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE dumich_tasks.members SET role='owner';
  RAISE EXCEPTION 'Role escalation unexpectedly allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
