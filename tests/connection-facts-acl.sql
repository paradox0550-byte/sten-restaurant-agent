SET ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',false),set_config('app.actor_id','alice',false);
DO $$ DECLARE f jsonb; BEGIN
 f:=dumich_connect.connection_facts();
 IF f->'70000000-0000-4000-8000-000000000001'->'telegram' IS NULL OR f::text ~ '(ciphertext|secret_digest|fixture-private)' THEN RAISE EXCEPTION 'Missing or unsafe facts'; END IF;
 IF jsonb_array_length(dumich_connect.connection_facts('{"provider":"telegram","page":0}')) NOT BETWEEN 1 AND 11 THEN RAISE EXCEPTION 'Audit paging failed'; END IF;
 PERFORM set_config('app.tenant_id','tenant-b',true);
 BEGIN PERFORM dumich_connect.connection_facts(); RAISE EXCEPTION 'wrong tenant allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('app.tenant_id','tenant-a',true); PERFORM set_config('app.actor_id','viewer',true);
 BEGIN PERFORM dumich_connect.connection_facts('{}'); RAISE EXCEPTION 'viewer allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
