BEGIN;
SET LOCAL search_path=pg_catalog;
-- Backwards compatible: add metadata and optional plan to each versioned accounting article.
CREATE OR REPLACE FUNCTION dumich_business.finance_report_totals(p jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE g text; vals jsonb:='{}'; plans jsonb:='{}'; row jsonb; f text; n numeric; a jsonb; group_keys constant text[]:=ARRAY['revenue','cost','labor','rent','other','nonOperatingIncome','nonOperatingExpense','incomeTax'];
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
  IF jsonb_typeof(row)<>'object' OR (row-ARRAY['group','article','amount','planAmount','code','section','reason'])<>'{}'::jsonb OR
     coalesce(row->>'group','')<>ALL(group_keys||ARRAY['information']) OR jsonb_typeof(row->'article') IS DISTINCT FROM 'string' OR
     length(btrim(row->>'article')) NOT BETWEEN 1 AND 200 OR (jsonb_typeof(row->'amount') IS DISTINCT FROM 'number' AND NOT (row->>'group'='information' AND row->'amount' IS NOT DISTINCT FROM 'null'::jsonb)) OR
     (row?'planAmount' AND jsonb_typeof(row->'planAmount') NOT IN ('number','null')) OR
     (row?'code' AND (jsonb_typeof(row->'code') IS DISTINCT FROM 'string' OR (row->>'code')!~'^[A-Za-z0-9._-]{1,60}$')) OR
     (row?'section' AND (jsonb_typeof(row->'section') IS DISTINCT FROM 'string' OR length(btrim(row->>'section')) NOT BETWEEN 1 AND 160)) OR
     (row->>'group'='information' AND (jsonb_typeof(row->'reason') IS DISTINCT FROM 'string' OR length(btrim(row->>'reason')) NOT BETWEEN 1 AND 300)) OR
     (row->>'group'<>'information' AND row?'reason') THEN
    RAISE EXCEPTION 'Invalid article' USING ERRCODE='22023'; END IF;
  IF row->>'code'='labor.014' AND row->>'group'<>'information' THEN RAISE EXCEPTION 'NDFL is informational' USING ERRCODE='22023'; END IF;
  IF row->>'code' IN ('cost.012','cost.024') AND row->>'group'<>'information' AND ((row->>'amount')::numeric>0 OR (row->>'planAmount')::numeric>0) THEN RAISE EXCEPTION 'Invalid surplus sign' USING ERRCODE='22023'; END IF;
  FOREACH f IN ARRAY ARRAY['amount','planAmount'] LOOP
   n:=(row->>f)::numeric;
   IF abs(n)>10000000000 OR n<>round(n,2) THEN RAISE EXCEPTION 'Invalid amount' USING ERRCODE='22023'; END IF;
  END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(a) x GROUP BY x->>'group',lower(btrim(x->>'article')) HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate article' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(a) x WHERE x?'code' GROUP BY x->>'code' HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate code' USING ERRCODE='22023'; END IF;
 FOREACH f IN ARRAY ARRAY['amount','planAmount'] LOOP
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(a) x WHERE x->>'group'<>'information' AND x->>'code'='conditional.004' AND (x->>f)::numeric<>0)
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(a) x WHERE x->>'group'<>'information' AND x->>'code' IN ('conditional.001','conditional.002','conditional.003') AND (x->>f)::numeric<>0)
   THEN RAISE EXCEPTION 'Aggregate utilities overlap' USING ERRCODE='22023'; END IF;
 END LOOP;
 FOREACH g IN ARRAY group_keys LOOP
  SELECT sum((x->>'amount')::numeric) INTO n FROM jsonb_array_elements(a) x WHERE x->>'group'=g;
  IF n IS NULL THEN RAISE EXCEPTION 'Group missing: %',g USING ERRCODE='22023'; END IF;
  vals:=vals||jsonb_build_object(g,n);
  SELECT CASE WHEN bool_and(jsonb_typeof(x->'planAmount') IS NOT DISTINCT FROM 'number') THEN sum((x->>'planAmount')::numeric) ELSE NULL END INTO n
  FROM jsonb_array_elements(a) x WHERE x->>'group'=g;
  plans:=plans||jsonb_build_object(g,n);
 END LOOP;
 n:=(vals->>'revenue')::numeric-(vals->>'cost')::numeric-(vals->>'labor')::numeric-(vals->>'rent')::numeric-(vals->>'other')::numeric;
 vals:=vals||jsonb_build_object('operatingProfit',n,'netProfit',n+(vals->>'nonOperatingIncome')::numeric-(vals->>'nonOperatingExpense')::numeric-(vals->>'incomeTax')::numeric);
 n:=(plans->>'revenue')::numeric-(plans->>'cost')::numeric-(plans->>'labor')::numeric-(plans->>'rent')::numeric-(plans->>'other')::numeric;
 plans:=plans||jsonb_build_object('operatingProfit',n,'netProfit',n+(plans->>'nonOperatingIncome')::numeric-(plans->>'nonOperatingExpense')::numeric-(plans->>'incomeTax')::numeric);
 RETURN vals||jsonb_build_object('planTotals',plans);
END $$;

REVOKE ALL ON FUNCTION dumich_business.finance_report_totals(jsonb) FROM PUBLIC;
COMMIT;
