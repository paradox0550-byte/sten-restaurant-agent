-- Synthetic data only. Roll back this fixture so later suites see their original state.
BEGIN;
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $$
DECLARE k uuid:='90000000-0000-4000-8000-000000000001'; d date:=(now() AT TIME ZONE 'Europe/Moscow')::date-2;
 r jsonb; receipt jsonb;
BEGIN
 PERFORM dumich_connect.manage('save',k,'{"revision":0,"objectId":"10000000-0000-4000-8000-000000000001","provider":"remarked","label":"Synthetic","externalId":"42","settings":{},"envelope":{"keyVersion":"v1","iv":"fixture","ciphertext":"fixture-private","tag":"fixture"}}');
 PERFORM dumich_connect.manage('check',k,'{"revision":1,"verified":true,"health":{}}');
 PERFORM dumich_connect.manage('resume',k,'{"revision":2}');
 receipt:=jsonb_build_array(jsonb_build_object('purchaseId',repeat('a',64),'guestId',repeat('b',64),'date',d,'amountCents',12300));
 PERFORM dumich_connect.history_write(k,3,d,d,receipt);
 PERFORM dumich_connect.history_write(k,3,d,d,receipt);
 r:=dumich_connect.history_read(k,3,d,d);
 IF jsonb_array_length(r->'records')<>1 OR jsonb_array_length(r->'covered')<>1 THEN RAISE EXCEPTION 'Invalid idempotency'; END IF;
 PERFORM dumich_connect.manage('schedule',k,'{"revision":3,"enabled":true,"intervalMinutes":60}');
 IF jsonb_array_length(dumich_connect.history_read(k,4,d,d)->'records')<>1 THEN RAISE EXCEPTION 'Schedule lost history'; END IF;
 BEGIN PERFORM dumich_connect.history_read(k,3,d,d); RAISE EXCEPTION 'Old revision accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM dumich_connect.manage('save',k,'{"revision":4,"objectId":"10000000-0000-4000-8000-000000000001","provider":"remarked","label":"New point","externalId":"43","settings":{}}');
 PERFORM dumich_connect.manage('check',k,'{"revision":5,"verified":true,"health":{}}');
 PERFORM dumich_connect.manage('resume',k,'{"revision":6}');
 IF jsonb_array_length(dumich_connect.history_read(k,7,d,d)->'records')<>0 THEN RAISE EXCEPTION 'Source crossing'; END IF;
 PERFORM dumich_connect.history_write(k,7,d,d,receipt);
 PERFORM dumich_connect.manage('save',k,'{"revision":7,"objectId":"10000000-0000-4000-8000-000000000001","provider":"remarked","label":"New credentials","externalId":"43","settings":{},"envelope":{"keyVersion":"v1","iv":"fixture2","ciphertext":"fixture-private2","tag":"fixture"}}');
 PERFORM dumich_connect.manage('check',k,'{"revision":8,"verified":true,"health":{}}');
 PERFORM dumich_connect.manage('resume',k,'{"revision":9}');
 IF jsonb_array_length(dumich_connect.history_read(k,10,d,d)->'records')<>0 THEN RAISE EXCEPTION 'Credential source crossing'; END IF;
 PERFORM set_config('app.tenant_id','tenant-b',true); PERFORM set_config('app.actor_id','bob',true);
 BEGIN PERFORM dumich_connect.history_read(k,10,d,d); RAISE EXCEPTION 'Cross tenant history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
