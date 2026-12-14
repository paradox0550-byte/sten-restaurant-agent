-- Historical marketing records; never store raw guest identifiers or contact details.
BEGIN;
CREATE TABLE IF NOT EXISTS dumich_connect.marketing_purchases (
 tenant_id text NOT NULL,
 connection_id uuid NOT NULL,
 revision bigint NOT NULL,
 purchase_id text NOT NULL CHECK (purchase_id ~ '^[0-9a-f]{64}$'),
 guest_id text CHECK (guest_id ~ '^[0-9a-f]{64}$'),
 visit_date date NOT NULL,
 amount_cents bigint NOT NULL,
 PRIMARY KEY (tenant_id, connection_id, revision, purchase_id),
 FOREIGN KEY (tenant_id, connection_id) REFERENCES dumich_connect.connections(tenant_id, connection_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS marketing_purchases_period_idx ON dumich_connect.marketing_purchases(tenant_id,connection_id,revision,visit_date);
CREATE TABLE IF NOT EXISTS dumich_connect.marketing_history_days (
 tenant_id text NOT NULL,
 connection_id uuid NOT NULL,
 revision bigint NOT NULL,
 covered_date date NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,connection_id,revision,covered_date),
 FOREIGN KEY (tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id) ON DELETE CASCADE
);
ALTER TABLE dumich_connect.marketing_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_purchases FORCE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_history_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.marketing_history_days FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.marketing_purchases,dumich_connect.marketing_history_days FROM PUBLIC;
-- No application grants until the revision-checked writer and reader are installed.

GRANT SELECT,INSERT,DELETE ON dumich_connect.marketing_purchases,dumich_connect.marketing_history_days TO dumich_connect_runtime;
CREATE POLICY marketing_purchase_runtime ON dumich_connect.marketing_purchases TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY marketing_days_runtime ON dumich_connect.marketing_history_days TO dumich_connect_runtime USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_org.history_lock_active_object(k uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM dumich_org.objects WHERE tenant_id=current_setting('app.tenant_id',true) AND object_id=k AND active FOR SHARE;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION dumich_org.history_lock_active_object(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_org.history_lock_active_object(uuid) TO dumich_connect_runtime;
ALTER FUNCTION dumich_org.history_lock_active_object(uuid) OWNER TO dumich_org_writer;
CREATE FUNCTION dumich_connect.history_guard(k uuid,r bigint) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); o uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT c.object_id INTO o FROM dumich_connect.connections c WHERE c.tenant_id=t AND c.connection_id=k AND c.revision=r AND c.provider='remarked' AND c.enabled AND c.state='verified' FOR SHARE;
 IF NOT FOUND OR NOT dumich_org.history_lock_active_object(o) THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='42501'; END IF;
 RETURN t;
END $$;
CREATE FUNCTION dumich_connect.history_write(k uuid,r bigint,s date,e date,records jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 IF s IS NULL OR e IS NULL OR e<s OR e-s>30 OR e>= (now() AT TIME ZONE 'Europe/Moscow')::date OR jsonb_typeof(records) IS DISTINCT FROM 'array' OR jsonb_array_length(records)>10000 THEN RAISE EXCEPTION 'Invalid history window' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||k::text,0));
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(records) AS x("purchaseId" text,"guestId" text,date date,"amountCents" bigint) WHERE x.date IS NULL OR x.date NOT BETWEEN s AND e) THEN RAISE EXCEPTION 'Invalid receipt date' USING ERRCODE='22023'; END IF;
 DELETE FROM dumich_connect.marketing_purchases WHERE tenant_id=t AND connection_id=k AND revision=r AND visit_date BETWEEN s AND e;
 INSERT INTO dumich_connect.marketing_purchases(tenant_id,connection_id,revision,purchase_id,guest_id,visit_date,amount_cents)
 SELECT t,k,r,x."purchaseId",x."guestId",x.date,x."amountCents" FROM jsonb_to_recordset(records) AS x("purchaseId" text,"guestId" text,date date,"amountCents" bigint);
 INSERT INTO dumich_connect.marketing_history_days(tenant_id,connection_id,revision,covered_date) SELECT t,k,r,s+i FROM generate_series(0,e-s) i ON CONFLICT DO NOTHING;
END $$;
CREATE FUNCTION dumich_connect.history_coverage(k uuid,r bigint,s date,e date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 IF s IS NULL OR e IS NULL OR e<s OR e-s>364 THEN RAISE EXCEPTION 'Invalid period' USING ERRCODE='22023'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(covered_date ORDER BY covered_date) FROM dumich_connect.marketing_history_days WHERE tenant_id=t AND connection_id=k AND revision=r AND covered_date BETWEEN s AND e),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION dumich_connect.history_guard(uuid,bigint),dumich_connect.history_write(uuid,bigint,date,date,jsonb),dumich_connect.history_coverage(uuid,bigint,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.history_write(uuid,bigint,date,date,jsonb),dumich_connect.history_coverage(uuid,bigint,date,date) TO dumich_app_dev;
CREATE FUNCTION dumich_connect.history_read(k uuid,r bigint,s date,e date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text; result jsonb;
BEGIN
 t:=dumich_connect.history_guard(k,r);
 IF s IS NULL OR e IS NULL OR e<s OR e-s>364 THEN RAISE EXCEPTION 'Invalid period' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM dumich_connect.marketing_purchases WHERE tenant_id=t AND connection_id=k AND revision=r AND visit_date BETWEEN s AND e)>100000 THEN RAISE EXCEPTION 'Period too large' USING ERRCODE='22023'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('purchaseId',purchase_id,'guestId',guest_id,'date',visit_date,'amountCents',amount_cents)),'[]'::jsonb) INTO result FROM dumich_connect.marketing_purchases WHERE tenant_id=t AND connection_id=k AND revision=r AND visit_date BETWEEN s AND e;
 RETURN jsonb_build_object('records',result,'covered',dumich_connect.history_coverage(k,r,s,e));
END $$;
REVOKE ALL ON FUNCTION dumich_connect.history_read(uuid,bigint,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.history_read(uuid,bigint,date,date) TO dumich_app_dev;
ALTER FUNCTION dumich_connect.history_guard(uuid,bigint) OWNER TO dumich_connect_runtime;
ALTER FUNCTION dumich_connect.history_write(uuid,bigint,date,date,jsonb) OWNER TO dumich_connect_runtime;
ALTER FUNCTION dumich_connect.history_coverage(uuid,bigint,date,date) OWNER TO dumich_connect_runtime;
ALTER FUNCTION dumich_connect.history_read(uuid,bigint,date,date) OWNER TO dumich_connect_runtime;
COMMIT;
