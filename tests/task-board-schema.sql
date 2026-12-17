-- Run only against disposable PostgreSQL after migration 008.
BEGIN;
DO $$ DECLARE b uuid:='00000000-0000-4000-8000-000000000001'; BEGIN
 INSERT INTO dumich_tasks.boards(tenant_id,board_id,title) VALUES('fixture',b,'Тест');
 INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role)
 SELECT 'fixture',b,'actor-'||s,s,CASE WHEN s=1 THEN 'owner' ELSE 'editor' END FROM generate_series(1,5) s;
 BEGIN
 INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES('fixture',b,'sixth',6,'editor');
 RAISE EXCEPTION 'Sixth slot accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES('fixture',b,'duplicate',5,'editor');
 RAISE EXCEPTION 'Duplicate slot accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
 INSERT INTO dumich_tasks.tasks(tenant_id,board_id,task_id,title,assignee_id) VALUES('fixture',b,b,'Тест','outside');
 RAISE EXCEPTION 'Outside assignee accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
ROLLBACK;
