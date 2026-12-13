BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE SCHEMA dumich_business;
REVOKE ALL ON SCHEMA dumich_business FROM PUBLIC;
CREATE ROLE dumich_business_writer NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_business,dumich_org,public TO dumich_business_writer;
GRANT USAGE ON SCHEMA dumich_business TO dumich_app_dev;
GRANT SELECT(tenant_id,auth_user_id,status,role) ON public.dumrauf_auth_memberships TO dumich_business_writer;
CREATE POLICY business_membership_read ON public.dumrauf_auth_memberships FOR SELECT TO dumich_business_writer USING(tenant_id=current_setting('app.tenant_id',true) AND auth_user_id=current_setting('app.actor_id',true));
GRANT SELECT ON dumich_org.objects TO dumich_business_writer;
CREATE POLICY business_object_read ON dumich_org.objects FOR SELECT TO dumich_business_writer USING(tenant_id=current_setting('app.tenant_id',true));
GRANT INSERT(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) ON public.dumrauf_runtime_audit TO dumich_business_writer;
CREATE POLICY business_audit_write ON public.dumrauf_runtime_audit FOR INSERT TO dumich_business_writer WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE TABLE dumich_business.records(
 tenant_id text NOT NULL,
 record_id uuid NOT NULL,
 object_id uuid NOT NULL,
 module text NOT NULL CHECK(module IN ('operations','people','marketing','audits','communications','finance','guests')),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 160),
 work_date date NOT NULL CHECK(work_date BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
 status text NOT NULL CHECK(status IN ('open','in_progress','done','archived')),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=12000),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,record_id),
 FOREIGN KEY(tenant_id,object_id) REFERENCES dumich_org.objects(tenant_id,object_id)
);
CREATE INDEX business_record_scope ON dumich_business.records(tenant_id,module,object_id,work_date DESC,record_id);
-- One non-archived daily snapshot per object and module prevents double-counting.
CREATE UNIQUE INDEX business_daily_snapshot ON dumich_business.records(tenant_id,module,object_id,work_date) WHERE module IN ('finance','guests') AND status<>'archived';
ALTER TABLE dumich_business.records ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_business.records FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_business.records FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT ON dumich_business.records TO dumich_business_writer;
GRANT UPDATE(title,work_date,status,payload,revision,updated_at) ON dumich_business.records TO dumich_business_writer;
CREATE POLICY business_writer ON dumich_business.records FOR ALL TO dumich_business_writer USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_business.list_records(m text,o uuid,d1 date,d2 date) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 IF m NOT IN ('operations','people','marketing','audits','communications','finance','guests') OR d1 IS NULL OR d2 IS NULL OR d2<d1 OR d2-d1>366 THEN RAISE EXCEPTION 'Invalid filter' USING ERRCODE='22023';END IF;
 IF o IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=o) THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501';END IF;
 SELECT jsonb_build_object('objects',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',object_id,'name',name,'active',active) ORDER BY name,object_id) FROM (SELECT object_id,name,active FROM dumich_org.objects WHERE tenant_id=t ORDER BY name,object_id LIMIT 500) q),'[]'::jsonb),
 'records',COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."workDate" DESC,r.id) FROM (SELECT record_id AS id,object_id AS "objectId",title,work_date AS "workDate",status,payload,revision,updated_at AS "updatedAt" FROM dumich_business.records WHERE tenant_id=t AND module=m AND (o IS NULL OR object_id=o) AND work_date BETWEEN d1 AND d2 ORDER BY work_date DESC,record_id LIMIT 200) r),'[]'::jsonb),
 'total',(SELECT count(*) FROM dumich_business.records WHERE tenant_id=t AND module=m AND (o IS NULL OR object_id=o) AND work_date BETWEEN d1 AND d2)) INTO result;
 RETURN result;
END $$;
CREATE FUNCTION dumich_business.save_record(k uuid,m text,o uuid,n text,d date,s text,p jsonb,expected integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); rev integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=o AND active) THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501';END IF;
 IF expected=0 THEN
 INSERT INTO dumich_business.records(tenant_id,record_id,object_id,module,title,work_date,status,payload) VALUES(t,k,o,m,btrim(n),d,s,p) RETURNING revision INTO rev;
 ELSE
 UPDATE dumich_business.records SET title=btrim(n),work_date=d,status=s,payload=p,revision=revision+1,updated_at=now() WHERE tenant_id=t AND record_id=k AND object_id=o AND module=m AND revision=expected RETURNING revision INTO rev;
 IF NOT FOUND THEN RAISE EXCEPTION 'Record changed or unavailable' USING ERRCODE='40001';END IF;
 END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,CASE WHEN expected=0 THEN 'business.record.create' ELSE 'business.record.update' END,now(),a,'success',jsonb_build_object('module',m,'objectId',o,'recordId',k,'revision',rev));
 RETURN rev;
END $$;
ALTER FUNCTION dumich_business.list_records(text,uuid,date,date) OWNER TO dumich_business_writer;
ALTER FUNCTION dumich_business.save_record(uuid,text,uuid,text,date,text,jsonb,integer) OWNER TO dumich_business_writer;
REVOKE ALL ON FUNCTION dumich_business.list_records(text,uuid,date,date),dumich_business.save_record(uuid,text,uuid,text,date,text,jsonb,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_business.list_records(text,uuid,date,date),dumich_business.save_record(uuid,text,uuid,text,date,text,jsonb,integer) TO dumich_app_dev;
COMMIT;
