-- Disposable fixture only; after migration 061, with tenant-a/b object fixtures.
BEGIN;
INSERT INTO public.dumrauf_auth_memberships(auth_user_id,tenant_id,role,status) VALUES('finance-admin-fixture','tenant-a','admin','active');
SET LOCAL ROLE dumich_app_dev;
SELECT set_config('app.tenant_id','tenant-a',true),set_config('app.actor_id','alice',true);
DO $$ DECLARE o uuid:='10000000-0000-4000-8000-000000000001'; k uuid:='91000000-0000-4000-8000-000000000061';m date:=DATE '2025-01-01';r jsonb; p jsonb;daily jsonb:='{"currency":"RUB","taxBasis":"Без НДС","source":"fixture","revenue":100,"cost":20,"labor":30,"rent":10,"other":5}';
BEGIN
 IF has_table_privilege(current_user,'dumich_business.finance_period_events','SELECT') OR has_table_privilege(current_user,'dumich_business.finance_daily_versions','UPDATE') THEN RAISE EXCEPTION 'Raw access'; END IF;
 IF has_function_privilege(current_user,'dumich_business.finance_month_snapshot(uuid,date)','EXECUTE') THEN RAISE EXCEPTION 'Snapshot bypass'; END IF;
 SELECT jsonb_build_object('currency','RUB','taxBasis','Без НДС','source','Synthetic','documentRef','Fixture-001','lines',jsonb_agg(jsonb_build_object('group',g,'article',g,'amount',CASE g WHEN 'revenue' THEN 120 WHEN 'cost' THEN 20 WHEN 'labor' THEN 30 WHEN 'rent' THEN 10 WHEN 'other' THEN 5 WHEN 'incomeTax' THEN 5 ELSE 0 END))) INTO p
 FROM unnest(ARRAY['revenue','cost','labor','rent','other','nonOperatingIncome','nonOperatingExpense','incomeTax']) g;
 -- New format retains plan and an excluded informational row; old group totals stay unchanged.
 SELECT jsonb_set(p,'{lines}',jsonb_agg(x||jsonb_build_object('code','fixture.'||(x->>'group'),'planAmount',CASE x->>'group' WHEN 'revenue' THEN 130 ELSE (x->>'amount')::numeric END))||jsonb_build_array(jsonb_build_object('group','information','article','Withholding','amount',NULL,'planAmount',NULL,'code','labor.014','reason','Informational'))) INTO p FROM jsonb_array_elements(p->'lines') x;
 BEGIN PERFORM dumich_business.finance_period_transition(o,m,'import',0,jsonb_set(p,'{lines,0,planAmount}','"bad"'),'Invalid plan');RAISE EXCEPTION 'Invalid plan accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;

 IF dumich_business.finance_periods(o,m,m,true,NULL)#>>'{periods,0,status}'<>'waiting' THEN RAISE EXCEPTION 'Premature closure'; END IF;
 PERFORM dumich_business.save_record(k,'finance',o,'Daily fixture',m,'open',daily,0);
 BEGIN PERFORM dumich_business.finance_period_transition(o,m,'approve',0,NULL,'Denied');RAISE EXCEPTION 'Approval without report';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM dumich_business.finance_period_transition(o,m,'import',0,p-'lines','Invalid');RAISE EXCEPTION 'Incomplete report accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM dumich_business.finance_period_transition(o,date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date,'import',0,p,'Invalid');RAISE EXCEPTION 'Current month accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 IF dumich_business.finance_period_transition(o,m,'import',0,p,'Original')<>1 THEN RAISE EXCEPTION 'Import failed';END IF;
 IF dumich_business.finance_periods(o,m,m,true,NULL)#>>'{periods,0,status}'<>'received' THEN RAISE EXCEPTION 'Import auto-approved';END IF;
 IF dumich_business.list_records('finance',o,m,m)#>>'{records,0,payload,revenue}'<>'100' THEN RAISE EXCEPTION 'Daily overwritten';END IF;
 BEGIN PERFORM dumich_business.finance_period_transition(o,m,'import',1,p,'Duplicate');RAISE EXCEPTION 'Duplicate report accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM dumich_business.finance_period_transition(o,m,'approve',1,NULL,'Denied');RAISE EXCEPTION 'Approval without reconciliation';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 IF dumich_business.finance_period_transition(o,m,'reconcile',1,NULL,'Incomplete synthetic month accepted')<>2 THEN RAISE EXCEPTION 'Reconcile failed';END IF;
 PERFORM dumich_business.save_record(k,'finance',o,'Daily correction',m,'open',daily||'{"revenue":110}',1);
 BEGIN PERFORM dumich_business.finance_period_transition(o,m,'approve',2,NULL,'Stale');RAISE EXCEPTION 'Stale reconciliation accepted';EXCEPTION WHEN serialization_failure THEN NULL;END;
 PERFORM dumich_business.finance_period_transition(o,m,'reconcile',2,NULL,'Reconciled again');
 PERFORM set_config('app.actor_id','finance-admin-fixture',true);
 BEGIN PERFORM dumich_business.finance_period_transition(o,m,'approve',3,NULL,'Admin denied');RAISE EXCEPTION 'Admin approved';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.actor_id','alice',true);
 IF dumich_business.finance_period_transition(o,m,'approve',3,NULL,'Owner approved')<>4 THEN RAISE EXCEPTION 'Approve failed';END IF;
 r:=dumich_business.finance_periods(o,m,m,true,NULL);
 IF r#>>'{periods,0,status}'<>'approved' OR r#>>'{periods,0,approved,totals,netProfit}'<>'50' OR r#>>'{periods,0,approved,totals,planTotals,netProfit}'<>'60' OR r#>>'{periods,0,approved,operational,totals,revenue}'<>'110' THEN RAISE EXCEPTION 'Invalid approved report: %',r; END IF;
 PERFORM dumich_business.finance_period_transition(o,m,'import',4,p||'{"documentRef":"Fixture-002"}','Corrected report');
 r:=dumich_business.finance_periods(o,m,m,true,NULL);
 IF r#>>'{periods,0,status}'<>'received' OR r#>>'{periods,0,approved,revision}'<>'4' OR jsonb_array_length(r#>'{periods,0,history}')<>5 THEN RAISE EXCEPTION 'Correction replaced history';END IF;
 IF (dumich_business.finance_periods(o,m,m,true,4)#>>'{periods,0,history,0,revision}')<>'3' THEN RAISE EXCEPTION 'History pagination failed';END IF;
 PERFORM set_config('app.tenant_id','tenant-b',true);PERFORM set_config('app.actor_id','bob',true);
 BEGIN PERFORM dumich_business.finance_periods(o,m,m,true,NULL);RAISE EXCEPTION 'Foreign read';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM dumich_business.finance_period_transition(o,m,'import',0,p,'Foreign');RAISE EXCEPTION 'Foreign write';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('app.tenant_id','tenant-a',true);PERFORM set_config('app.actor_id','viewer',true);
 BEGIN PERFORM dumich_business.finance_periods(o,m,m,true,NULL);RAISE EXCEPTION 'Viewer read';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM dumich_business.finance_daily_versions WHERE tenant_id='tenant-a' AND record_id='91000000-0000-4000-8000-000000000061')<>2 THEN RAISE EXCEPTION 'Daily revisions not retained';END IF;
END $$;
ROLLBACK;
