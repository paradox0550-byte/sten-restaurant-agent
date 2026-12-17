BEGIN;
SET LOCAL search_path=pg_catalog;
-- Accounting periods are append-only, independent of the operational journal.
CREATE TABLE dumich_business.finance_period_events(
 tenant_id text NOT NULL, object_id uuid NOT NULL, month date NOT NULL CHECK(month=make_date(extract(year from month)::int,extract(month from month)::int,1) AND month BETWEEN DATE '2000-01-01' AND DATE '2100-12-01'),
 revision integer NOT NULL CHECK(revision>0), action text NOT NULL CHECK(action IN ('import','reconcile','approve')),
 report jsonb NOT NULL CHECK(jsonb_typeof(report)='object' AND octet_length(report::text)<=100000),
 operational jsonb, note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 2000),
 actor_id text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,object_id,month,revision),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id),
 CHECK((action='import' AND operational IS NULL) OR (action IN ('reconcile','approve') AND operational IS NOT NULL))
);
CREATE TABLE dumich_business.finance_daily_versions(
 tenant_id text NOT NULL,record_id uuid NOT NULL,revision integer NOT NULL,object_id uuid NOT NULL,
 work_date date NOT NULL,snapshot jsonb NOT NULL, captured_at timestamptz NOT NULL DEFAULT now(),actor_id text,
 PRIMARY KEY(tenant_id,record_id,revision),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id)
);
CREATE INDEX finance_daily_versions_scope ON dumich_business.finance_daily_versions(tenant_id,object_id,work_date);
ALTER TABLE dumich_business.finance_period_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_business.finance_period_events FORCE ROW LEVEL SECURITY;
ALTER TABLE dumich_business.finance_daily_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_business.finance_daily_versions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_business.finance_period_events,dumich_business.finance_daily_versions FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT ON dumich_business.finance_period_events,dumich_business.finance_daily_versions TO dumich_business_writer;
CREATE POLICY finance_period_scope ON dumich_business.finance_period_events FOR ALL TO dumich_business_writer USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY finance_daily_scope ON dumich_business.finance_daily_versions FOR ALL TO dumich_business_writer USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));

CREATE FUNCTION dumich_business.capture_finance_daily() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.module<>'finance' THEN RETURN NEW; END IF;
 -- Same lock as period transitions: corrections cannot race the closure snapshot.
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id||':'||NEW.object_id::text,6101));
 IF TG_OP='UPDATE' THEN
  INSERT INTO dumich_business.finance_daily_versions(tenant_id,record_id,revision,object_id,work_date,snapshot,actor_id)
   VALUES(OLD.tenant_id,OLD.record_id,OLD.revision,OLD.object_id,OLD.work_date,to_jsonb(OLD),NULL)
   ON CONFLICT DO NOTHING;
 END IF;
 INSERT INTO dumich_business.finance_daily_versions(tenant_id,record_id,revision,object_id,work_date,snapshot,actor_id)
  VALUES(NEW.tenant_id,NEW.record_id,NEW.revision,NEW.object_id,NEW.work_date,to_jsonb(NEW),current_setting('app.actor_id',true))
  ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
ALTER FUNCTION dumich_business.capture_finance_daily() OWNER TO dumich_business_writer;
REVOKE ALL ON FUNCTION dumich_business.capture_finance_daily() FROM PUBLIC;
CREATE TRIGGER capture_finance_daily AFTER INSERT OR UPDATE ON dumich_business.records FOR EACH ROW WHEN(NEW.module='finance') EXECUTE FUNCTION dumich_business.capture_finance_daily();

-- Complete explicit groups (zero is explicit); original article labels retained.
CREATE FUNCTION dumich_business.finance_report_totals(p jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE g text; vals jsonb:='{}'; row jsonb; n numeric; a jsonb; group_keys constant text[]:=ARRAY['revenue','cost','labor','rent','other','nonOperatingIncome','nonOperatingExpense','incomeTax'];
BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' OR octet_length(p::text)>100000 OR
    (p - ARRAY['currency','taxBasis','source','lines','documentRef'])<>'{}'::jsonb OR
    coalesce(p->>'currency','') NOT IN ('RUB','USD','EUR','GBP') OR coalesce(p->>'taxBasis','') NOT IN ('С НДС','Без НДС') OR
    jsonb_typeof(p->'source') IS DISTINCT FROM 'string' OR length(btrim(p->>'source')) NOT BETWEEN 1 AND 300 OR
    jsonb_typeof(p->'documentRef') IS DISTINCT FROM 'string' OR length(btrim(p->>'documentRef')) NOT BETWEEN 1 AND 500 OR
    jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid report' USING ERRCODE='22023'; END IF;
 a:=p->'lines';
 IF jsonb_array_length(a) NOT BETWEEN 8 AND 200 THEN RAISE EXCEPTION 'Invalid lines' USING ERRCODE='22023'; END IF;
 FOR row IN SELECT value FROM jsonb_array_elements(a) LOOP
  IF jsonb_typeof(row)<>'object' OR (row-ARRAY['group','article','amount'])<>'{}'::jsonb OR
     coalesce(row->>'group','')<>ALL(group_keys) OR jsonb_typeof(row->'article') IS DISTINCT FROM 'string' OR
     length(btrim(row->>'article')) NOT BETWEEN 1 AND 200 OR jsonb_typeof(row->'amount') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Invalid article' USING ERRCODE='22023'; END IF;
  n:=(row->>'amount')::numeric;
  IF abs(n)>10000000000 OR n<>round(n,2) THEN RAISE EXCEPTION 'Invalid amount' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(a) x GROUP BY x->>'group',lower(btrim(x->>'article')) HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate article' USING ERRCODE='22023'; END IF;
 FOREACH g IN ARRAY group_keys LOOP
  SELECT sum((x->>'amount')::numeric) INTO n FROM jsonb_array_elements(a) x WHERE x->>'group'=g;
  IF n IS NULL THEN RAISE EXCEPTION 'Group missing: %',g USING ERRCODE='22023'; END IF;
  vals:=vals||jsonb_build_object(g,n);
 END LOOP;
 n:=(vals->>'revenue')::numeric-(vals->>'cost')::numeric-(vals->>'labor')::numeric-(vals->>'rent')::numeric-(vals->>'other')::numeric;
 RETURN vals||jsonb_build_object('operatingProfit',n,'netProfit',n+(vals->>'nonOperatingIncome')::numeric-(vals->>'nonOperatingExpense')::numeric-(vals->>'incomeTax')::numeric);
END $$;

-- Only internal use under the scoped writer; never expose raw rows.
CREATE FUNCTION dumich_business.finance_month_snapshot(o uuid,m date) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); last_day date:=(m+interval '1 month')::date-1; days int; expected int:=last_day-m+1; bases int; currency text; tax text; vals jsonb:='{}'; g text; n numeric; fingerprint text;
BEGIN
 SELECT count(*),count(DISTINCT (payload->>'currency',payload->>'taxBasis')),min(payload->>'currency'),min(payload->>'taxBasis'),
 md5(coalesce(jsonb_agg(jsonb_build_array(record_id,revision,work_date,payload) ORDER BY work_date,record_id)::text,'[]'))
 INTO days,bases,currency,tax,fingerprint
 FROM dumich_business.records WHERE tenant_id=t AND object_id=o AND module='finance' AND status<>'archived' AND work_date BETWEEN m AND last_day;
 IF days=0 OR bases<>1 OR coalesce(currency,'') NOT IN ('RUB','USD','EUR','GBP') OR coalesce(tax,'') NOT IN ('С НДС','Без НДС') THEN currency:=NULL;tax:=NULL; END IF;
 FOREACH g IN ARRAY ARRAY['revenue','cost','labor','rent','other'] LOOP
  SELECT CASE WHEN count(*)>0 AND bool_and(CASE WHEN jsonb_typeof(payload->g)='number' THEN (payload->>g)::numeric>=0 ELSE false END)
    THEN sum(CASE WHEN jsonb_typeof(payload->g)='number' THEN (payload->>g)::numeric END) ELSE NULL END INTO n
  FROM dumich_business.records WHERE tenant_id=t AND object_id=o AND module='finance' AND status<>'archived' AND work_date BETWEEN m AND last_day;
  IF currency IS NULL THEN n:=NULL; END IF;
  vals:=vals||jsonb_build_object(g,n);
 END LOOP;
 RETURN jsonb_build_object('days',days,'expectedDays',expected,'currency',currency,'taxBasis',tax,'fingerprint',fingerprint,'totals',vals||jsonb_build_object('operatingProfit',(vals->>'revenue')::numeric-(vals->>'cost')::numeric-(vals->>'labor')::numeric-(vals->>'rent')::numeric-(vals->>'other')::numeric));
END $$;

CREATE FUNCTION dumich_business.finance_period_transition(o uuid,m date,command text,expected integer,p jsonb,reason text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); r text; prior dumich_business.finance_period_events%ROWTYPE; snap jsonb; rev integer;
BEGIN
 SELECT role INTO r FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active';
 IF coalesce(r,'') NOT IN ('owner','admin') OR (command='approve' AND r<>'owner') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=o) THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501'; END IF;
 IF m IS NULL OR m<>date_trunc('month',m)::date OR m<DATE '2000-01-01' OR m>=date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date OR
    command IS NULL OR command NOT IN ('import','reconcile','approve') OR expected IS NULL OR expected<0 OR reason IS NULL OR length(btrim(reason)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Invalid transition' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||o::text,6101));
 SELECT * INTO prior FROM dumich_business.finance_period_events WHERE tenant_id=t AND object_id=o AND month=m ORDER BY revision DESC LIMIT 1;
 IF coalesce(prior.revision,0)<>expected THEN RAISE EXCEPTION 'Period changed' USING ERRCODE='40001'; END IF;
 IF command='import' THEN
  PERFORM dumich_business.finance_report_totals(p);
  IF prior.revision IS NOT NULL AND p=prior.report THEN RAISE EXCEPTION 'Identical report' USING ERRCODE='22023'; END IF;
 ELSIF command='reconcile' THEN
  IF p IS NOT NULL OR coalesce(prior.action,'') NOT IN ('import','reconcile') THEN RAISE EXCEPTION 'Report required' USING ERRCODE='22023'; END IF;
  p:=prior.report; snap:=dumich_business.finance_month_snapshot(o,m);
  IF (snap->>'days')::int>0 AND (snap->>'currency' IS DISTINCT FROM p->>'currency' OR snap->>'taxBasis' IS DISTINCT FROM p->>'taxBasis') THEN RAISE EXCEPTION 'Incompatible accounting basis' USING ERRCODE='22023'; END IF;
 ELSE
  IF p IS NOT NULL OR prior.action IS DISTINCT FROM 'reconcile' THEN RAISE EXCEPTION 'Reconciliation required' USING ERRCODE='22023'; END IF;
  p:=prior.report;snap:=dumich_business.finance_month_snapshot(o,m);
  IF snap IS DISTINCT FROM prior.operational THEN RAISE EXCEPTION 'Daily data changed; reconcile again' USING ERRCODE='40001'; END IF;
 END IF;
 rev:=expected+1;
 INSERT INTO dumich_business.finance_period_events(tenant_id,object_id,month,revision,action,report,operational,note,actor_id) VALUES(t,o,m,rev,command,p,snap,btrim(reason),a);
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'business.finance.period.'||command,now(),a,'success',jsonb_build_object('objectId',o,'month',m,'revision',rev));
 RETURN rev;
END $$;

CREATE FUNCTION dumich_business.finance_periods(o uuid,from_month date,to_month date,details boolean,before_revision integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF o IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=o) THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501'; END IF;
 IF from_month IS NULL OR to_month IS NULL OR from_month<>date_trunc('month',from_month)::date OR to_month<>date_trunc('month',to_month)::date OR
     from_month<DATE '2000-01-01' OR to_month>DATE '2100-12-01' OR to_month>date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date OR to_month<from_month OR to_month>=from_month+interval '120 months' OR (details AND from_month<>to_month) OR (before_revision IS NOT NULL AND (NOT details OR before_revision<1)) THEN RAISE EXCEPTION 'Invalid period' USING ERRCODE='22023'; END IF;
 SELECT jsonb_build_object('objectId',o,'objects',coalesce((SELECT jsonb_agg(jsonb_build_object('id',object_id,'name',name,'active',active) ORDER BY name,object_id) FROM (SELECT object_id,name,active FROM dumich_org.objects WHERE tenant_id=t ORDER BY name,object_id LIMIT 500) q),'[]'::jsonb),
 'periods',CASE WHEN o IS NULL THEN '[]'::jsonb ELSE coalesce((
 SELECT jsonb_agg(jsonb_build_object('month',mon,'revision',coalesce(l.revision,0),
 'status',CASE WHEN l.action='approve' THEN 'approved' WHEN l.revision IS NOT NULL THEN 'received' WHEN mon<date_trunc('month',now() AT TIME ZONE 'Europe/Moscow')::date THEN 'waiting' ELSE 'current' END,
 'reconciled',coalesce(l.action='reconcile',false),'latest',CASE WHEN details AND l.revision IS NOT NULL THEN to_jsonb(l)-'tenant_id'-'object_id' ELSE NULL END,
 'approved',CASE WHEN ap.revision IS NOT NULL THEN jsonb_build_object('revision',ap.revision,'currency',ap.report->>'currency','taxBasis',ap.report->>'taxBasis','totals',dumich_business.finance_report_totals(ap.report),'operational',ap.operational,'occurredAt',ap.occurred_at) END,
 'operational',CASE WHEN details THEN dumich_business.finance_month_snapshot(o,mon) END,
 'history',CASE WHEN details THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('revision',revision,'action',action,'actorId',actor_id,'occurredAt',occurred_at,'note',note,'source',report->>'source','documentRef',report->>'documentRef','totals',dumich_business.finance_report_totals(report),'report',report,'operational',operational) ORDER BY revision DESC),'[]'::jsonb) FROM (SELECT * FROM dumich_business.finance_period_events WHERE tenant_id=t AND object_id=o AND month=mon AND (before_revision IS NULL OR revision<before_revision) ORDER BY revision DESC LIMIT 10) hist) END) ORDER BY mon DESC)
 FROM (SELECT generate_series(from_month::timestamp,to_month::timestamp,interval '1 month')::date AS mon) months
 LEFT JOIN LATERAL(SELECT * FROM dumich_business.finance_period_events WHERE tenant_id=t AND object_id=o AND month=mon ORDER BY revision DESC LIMIT 1) l ON true
 LEFT JOIN LATERAL(SELECT * FROM dumich_business.finance_period_events WHERE tenant_id=t AND object_id=o AND month=mon AND action='approve' ORDER BY revision DESC LIMIT 1) ap ON true
 ),'[]'::jsonb) END) INTO result;
 RETURN result;
END $$;

ALTER FUNCTION dumich_business.finance_report_totals(jsonb) OWNER TO dumich_business_writer;
ALTER FUNCTION dumich_business.finance_month_snapshot(uuid,date) OWNER TO dumich_business_writer;
ALTER FUNCTION dumich_business.finance_period_transition(uuid,date,text,integer,jsonb,text) OWNER TO dumich_business_writer;
ALTER FUNCTION dumich_business.finance_periods(uuid,date,date,boolean,integer) OWNER TO dumich_business_writer;
REVOKE ALL ON FUNCTION dumich_business.finance_report_totals(jsonb),dumich_business.finance_month_snapshot(uuid,date),dumich_business.finance_period_transition(uuid,date,text,integer,jsonb,text),dumich_business.finance_periods(uuid,date,date,boolean,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_business.finance_period_transition(uuid,date,text,integer,jsonb,text),dumich_business.finance_periods(uuid,date,date,boolean,integer) TO dumich_app_dev;
COMMIT;
