-- Manual observations are kept separate from verified accounting facts.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE ROLE dumich_impact_acl NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_impact_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_tasks TO dumich_impact_acl;
GRANT CREATE ON SCHEMA dumich_tasks TO dumich_impact_acl;
GRANT SELECT(tenant_id,board_id,actor_id,role) ON dumich_tasks.members TO dumich_impact_acl;
GRANT SELECT(tenant_id,auth_user_id,role,status) ON public.dumrauf_auth_memberships TO dumich_impact_acl;
GRANT SELECT(tenant_id,board_id,object_id) ON dumich_tasks.boards TO dumich_impact_acl;
GRANT SELECT(tenant_id,board_id,task_id,revision,status,audit_data,source_key),UPDATE(audit_data,revision) ON dumich_tasks.tasks TO dumich_impact_acl;
GRANT INSERT(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) ON public.dumrauf_runtime_audit TO dumich_impact_acl;
CREATE POLICY impact_members ON dumich_tasks.members FOR SELECT TO dumich_impact_acl USING(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE POLICY impact_access ON public.dumrauf_auth_memberships FOR SELECT TO dumich_impact_acl USING(tenant_id=current_setting('app.tenant_id',true) AND auth_user_id=current_setting('app.actor_id',true));
CREATE POLICY impact_board ON dumich_tasks.boards FOR SELECT TO dumich_impact_acl USING(tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY impact_read ON dumich_tasks.tasks FOR SELECT TO dumich_impact_acl USING(tenant_id=current_setting('app.tenant_id',true) AND source_key LIKE 'decision.%');
CREATE POLICY impact_update ON dumich_tasks.tasks FOR UPDATE TO dumich_impact_acl USING(tenant_id=current_setting('app.tenant_id',true) AND source_key LIKE 'decision.%') WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND source_key LIKE 'decision.%');
CREATE POLICY impact_log ON public.dumrauf_runtime_audit FOR INSERT TO dumich_impact_acl WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND actor_id=current_setting('app.actor_id',true));
CREATE FUNCTION dumich_tasks.measure(b uuid,k uuid,r bigint,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); br text; data jsonb; st text; result jsonb; baseline jsonb; actual numeric; delta numeric; v bigint; obj uuid;
BEGIN
 SELECT m.role,d.audit_data,d.status,x.object_id INTO br,data,st,obj FROM dumich_tasks.members m
 JOIN public.dumrauf_auth_memberships u ON u.tenant_id=t AND u.auth_user_id=a AND u.status='active' AND u.role IN ('owner','admin','manager')
 JOIN dumich_tasks.tasks d ON d.tenant_id=t AND d.board_id=b AND d.task_id=k AND d.revision=r
 JOIN dumich_tasks.boards x ON x.tenant_id=t AND x.board_id=b
 WHERE m.tenant_id=t AND m.actor_id=a AND m.board_id=b AND m.role IN ('owner','editor') FOR UPDATE OF d;
 IF NOT FOUND OR data->>'source' IS DISTINCT FROM 'deviation' THEN RAISE EXCEPTION 'Stale or denied' USING ERRCODE='42501'; END IF;
 IF coalesce(p->>'period','') !~ '^20[0-9]{2}-(0[1-9]|1[012])$' OR jsonb_typeof(p->'actual') IS DISTINCT FROM 'number' OR
 octet_length(p::text)>4000 OR length(btrim(coalesce(p->>'source',''))) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid measurement' USING ERRCODE='22023'; END IF;
 actual:=(p->>'actual')::numeric;
 IF st='new' AND r=0 AND NOT data?'baseline' AND p->>'kind'='deviation' AND jsonb_typeof(p->'target')='number' AND p->>'direction' IN ('min','max')
  AND length(btrim(p->>'plan')) BETWEEN 1 AND 200 AND length(btrim(p->>'scope')) BETWEEN 1 AND 200 AND length(btrim(p->>'metric')) BETWEEN 1 AND 200 AND length(btrim(p->>'unit')) BETWEEN 1 AND 200 THEN
  result:=jsonb_build_object('period',p->>'period','actual',actual,'target',(p->>'target')::numeric,'direction',p->>'direction','metric',p->>'metric','unit',p->>'unit','scope',p->>'scope','source',p->>'source','plan',p->>'plan','object',obj,'method','manual.month.v1');
  UPDATE dumich_tasks.tasks SET audit_data=audit_data||jsonb_build_object('baseline',result) WHERE tenant_id=t AND board_id=b AND task_id=k AND revision=r RETURNING revision INTO v;
 ELSIF br='owner' AND st='done' AND data?'baseline' AND NOT data?'measurement' AND data#>>'{acceptance,decision}'='accept'
  AND p->>'kind'='result' AND p->>'period'>data#>>'{baseline,period}' AND p->>'period'<to_char(now() AT TIME ZONE 'Europe/Moscow','YYYY-MM')
  AND data#>>'{baseline,object}' IS NOT DISTINCT FROM obj::text THEN
  baseline:=data->'baseline';
  delta:=actual-(baseline->>'actual')::numeric;
  result:=jsonb_build_object('at',now(),'period',p->>'period','source',p->>'source','actual',actual,'delta',delta,'improved',CASE baseline->>'direction' WHEN 'max' THEN delta<0 ELSE delta>0 END,'causality','unknown');
  UPDATE dumich_tasks.tasks SET audit_data=audit_data||jsonb_build_object('measurement',result),revision=revision+1 WHERE tenant_id=t AND board_id=b AND task_id=k AND revision=r RETURNING revision INTO v;
 ELSE RAISE EXCEPTION 'Unconfirmed or incompatible' USING ERRCODE='42501'; END IF;
 IF v IS NULL THEN RAISE EXCEPTION 'Stale measurement' USING ERRCODE='42501'; END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'task.measure',now(),a,'success',jsonb_build_object('task',k,'board',b,'revision',v,'method','manual.month.v1'));
 RETURN result;
END $$;
ALTER FUNCTION dumich_tasks.measure(uuid,uuid,bigint,jsonb) OWNER TO dumich_impact_acl;
REVOKE ALL ON FUNCTION dumich_tasks.measure(uuid,uuid,bigint,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.measure(uuid,uuid,bigint,jsonb) TO dumich_app_dev;
REVOKE CREATE ON SCHEMA dumich_tasks FROM dumich_impact_acl;
REVOKE dumich_impact_acl FROM CURRENT_USER;
COMMIT;
