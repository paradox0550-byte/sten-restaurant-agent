BEGIN;
INSERT INTO dumich_tasks.boards(tenant_id,board_id,title) VALUES ('a','00000000-0000-4000-8000-000000000001','A'),('b','00000000-0000-4000-8000-000000000002','B');
INSERT INTO dumich_tasks.members VALUES ('a','00000000-0000-4000-8000-000000000001','owner',1,'owner'),('a','00000000-0000-4000-8000-000000000001','editor',2,'editor'),('a','00000000-0000-4000-8000-000000000001','viewer',3,'viewer'),('b','00000000-0000-4000-8000-000000000002','owner',1,'owner');
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','a',true);
DO $$ DECLARE who text; BEGIN
 FOREACH who IN ARRAY ARRAY['owner','editor','viewer'] LOOP
 PERFORM set_config('app.actor_id',who,true);
 IF (SELECT count(*) FROM dumich_tasks.boards)<>1 OR (SELECT count(*) FROM dumich_tasks.members)<>3 THEN RAISE EXCEPTION 'Incorrect board visibility'; END IF;
 IF dumich_tasks.board_role('a','00000000-0000-4000-8000-000000000001') IS DISTINCT FROM who THEN RAISE EXCEPTION 'Incorrect role'; END IF;
 IF EXISTS(SELECT 1 FROM dumich_tasks.boards WHERE tenant_id='b') THEN RAISE EXCEPTION 'Cross tenant leak'; END IF;
 END LOOP;
 PERFORM set_config('app.actor_id','outsider',true);
 IF EXISTS(SELECT 1 FROM dumich_tasks.boards) THEN RAISE EXCEPTION 'Outsider leak'; END IF;
 BEGIN UPDATE dumich_tasks.members SET role='owner'; RAISE EXCEPTION 'Write allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
