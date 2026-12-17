-- Dev: explicit object-level write consent, bounded task mutations and calendar occurrence identity.
BEGIN;
SET LOCAL lock_timeout='3s';
GRANT dumich_business_writer,dumich_board_acl TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA dumich_business TO dumich_business_writer;
GRANT CREATE ON SCHEMA dumich_tasks TO dumich_board_acl;
ALTER TABLE dumich_business.chatgpt_access DROP CONSTRAINT chatgpt_access_sections_check;
ALTER TABLE dumich_business.chatgpt_access ADD CONSTRAINT chatgpt_access_sections_check CHECK(cardinality(sections) BETWEEN 1 AND 12 AND array_position(sections,NULL) IS NULL AND sections <@ ARRAY['finance','operations','people','guests','marketing','audits','communications','tasks','documents','integrations','tasks_write','calendar_sync']::text[] AND (NOT 'tasks_write'=ANY(sections) OR 'tasks'=ANY(sections)) AND (NOT 'calendar_sync'=ANY(sections) OR ARRAY['tasks','tasks_write','integrations']::text[]<@sections));
SET LOCAL ROLE dumich_business_writer;
CREATE OR REPLACE FUNCTION dumich_business.chatgpt_set_access(o uuid,s text[],days integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF ('tasks_write'=ANY(s) AND NOT 'tasks'=ANY(s)) OR ('calendar_sync'=ANY(s) AND NOT ARRAY['tasks','tasks_write','integrations']::text[]<@s) THEN RAISE EXCEPTION 'Explicit dependent permissions required' USING ERRCODE='22023'; END IF;
 IF o IS NULL OR s IS NULL OR days IS NULL OR cardinality(s)>12 OR array_position(s,NULL) IS NOT NULL OR NOT s <@ ARRAY['finance','operations','people','guests','marketing','audits','communications','tasks','documents','integrations','tasks_write','calendar_sync']::text[] THEN RAISE EXCEPTION 'Invalid permissions' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM dumich_org.objects WHERE tenant_id=t AND object_id=o AND (active OR cardinality(s)=0)) THEN RAISE EXCEPTION 'Object unavailable' USING ERRCODE='42501'; END IF;
 IF cardinality(s)=0 THEN
 DELETE FROM dumich_business.chatgpt_access WHERE tenant_id=t AND actor_id=a AND object_id=o;
 ELSE
 IF days NOT IN (1,7,30) OR cardinality(s)<>(SELECT count(DISTINCT v) FROM unnest(s) v) THEN RAISE EXCEPTION 'Invalid permission duration' USING ERRCODE='22023'; END IF;
 INSERT INTO dumich_business.chatgpt_access(tenant_id,actor_id,object_id,sections,expires_at) VALUES(t,a,o,s,now()+make_interval(days=>days))
 ON CONFLICT(tenant_id,actor_id,object_id) DO UPDATE SET sections=excluded.sections,expires_at=excluded.expires_at;
 END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,CASE WHEN cardinality(s)=0 THEN 'chatgpt.access.revoke' ELSE 'chatgpt.access.grant' END,now(),a,'success',jsonb_build_object('objectId',o,'sections',s,'days',days));
END $$;
CREATE FUNCTION dumich_business.require_task_write(o uuid,calendar boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF calendar IS NULL OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role='owner') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM dumich_business.chatgpt_access g JOIN dumich_org.objects o0 USING(tenant_id,object_id)
 WHERE g.tenant_id=t AND g.actor_id=a AND g.object_id=o AND o0.active AND g.expires_at>clock_timestamp() AND ARRAY['tasks','tasks_write']::text[]<@g.sections AND (NOT calendar OR ARRAY['calendar_sync','integrations']::text[]<@g.sections) FOR SHARE OF g;
 IF NOT FOUND THEN RAISE EXCEPTION 'Explicit task write permission required' USING ERRCODE='42501'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION dumich_business.require_task_write(uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_business.require_task_write(uuid,boolean) TO dumich_board_acl,dumich_app_dev;
RESET ROLE;
GRANT USAGE ON SCHEMA dumich_business,dumich_connect TO dumich_board_acl;
GRANT UPDATE(title,due_at) ON dumich_tasks.tasks TO dumich_board_acl;
GRANT SELECT(tenant_id,board_id,task_id) ON dumich_connect.telegram_task_dispatch TO dumich_board_acl;
CREATE POLICY mcp_write_dispatch_read ON dumich_connect.telegram_task_dispatch FOR SELECT TO dumich_board_acl USING(tenant_id=current_setting('app.tenant_id',true));
SET LOCAL ROLE dumich_board_acl;
CREATE FUNCTION dumich_tasks.mcp_write_task(o uuid,b uuid,op text,k uuid,rev bigint,key text,n text,day date,tm text,crit text,prio text,assigned text,cal jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); previous record; due timestamptz; data jsonb; fp text; v bigint;
BEGIN
 PERFORM dumich_business.require_task_write(o,op='calendar');
 IF dumich_tasks.board_role(t,b) IS DISTINCT FROM 'owner' OR NOT EXISTS(SELECT 1 FROM dumich_tasks.boards WHERE tenant_id=t AND board_id=b AND object_id=o) OR op IS NULL OR op NOT IN ('create','update','calendar') OR n IS NULL OR length(btrim(n)) NOT BETWEEN 1 AND 200 OR n ~ '[[:cntrl:]]' OR day IS NULL OR day<'2000-01-01'::date OR day>'2099-12-31'::date OR (tm IS NOT NULL AND tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') OR crit IS NULL OR length(btrim(crit)) NOT BETWEEN 1 AND 500 OR prio IS NULL OR prio NOT IN ('normal','high','critical') OR k IS NULL THEN RAISE EXCEPTION 'Invalid task or board' USING ERRCODE='42501'; END IF;
 IF op='calendar' AND (cal IS NULL OR jsonb_typeof(cal)<>'object' OR cal->>'eventKey' IS NULL OR cal->>'eventKey' !~ '^[0-9a-f]{64}$' OR cal->>'from' IS NULL OR cal->>'to' IS NULL OR assigned IS DISTINCT FROM a) THEN RAISE EXCEPTION 'Invalid calendar event' USING ERRCODE='22023'; END IF;
 IF op<>'calendar' AND cal IS NOT NULL THEN RAISE EXCEPTION 'Unexpected calendar event' USING ERRCODE='22023'; END IF;
 IF op<>'update' AND (key IS NULL OR key !~ '^decision[.][0-9a-f]{64}$' OR rev IS NOT NULL OR assigned IS NULL OR NOT EXISTS(SELECT 1 FROM dumich_tasks.members m JOIN public.dumrauf_auth_memberships u ON u.tenant_id=m.tenant_id AND u.auth_user_id=m.actor_id WHERE m.tenant_id=t AND m.board_id=b AND m.actor_id=assigned AND u.status='active')) THEN RAISE EXCEPTION 'Invalid task source or assignee' USING ERRCODE='42501'; END IF;
 IF op='update' AND (rev IS NULL OR rev<0 OR key IS NOT NULL OR assigned IS NOT NULL) THEN RAISE EXCEPTION 'Invalid revision' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||b::text,0));
 IF NOT EXISTS(SELECT 1 FROM dumich_tasks.boards WHERE tenant_id=t AND board_id=b AND object_id=o) THEN RAISE EXCEPTION 'Board changed' USING ERRCODE='42501'; END IF;
 due:=CASE WHEN tm IS NULL THEN (((day+1)::timestamp AT TIME ZONE 'Europe/Moscow')-interval '1 second') ELSE ((day+tm::time) AT TIME ZONE 'Europe/Moscow') END;
 fp:=encode(sha256(convert_to(jsonb_build_array(n,day,tm,crit,prio,assigned,cal)::text,'UTF8')),'hex');
 IF op<>'update' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(t||':'||key,0));
  SELECT task_id,board_id,status,revision,assignee_id,audit_data INTO previous FROM dumich_tasks.tasks WHERE tenant_id=t AND source_key=key FOR UPDATE;
  IF FOUND THEN
   IF previous.board_id<>b THEN RETURN jsonb_build_object('status','conflict'); END IF;
   IF op='create' THEN RETURN jsonb_build_object('status',CASE WHEN previous.audit_data->>'digest'=fp THEN 'unchanged' ELSE 'conflict' END,'taskId',previous.task_id,'revision',previous.revision); END IF;
   IF previous.audit_data->>'calendarDigest'=fp THEN RETURN jsonb_build_object('status','unchanged','taskId',previous.task_id,'revision',previous.revision); END IF;
   IF previous.status<>'new' OR previous.assignee_id IS DISTINCT FROM a OR previous.audit_data->>'calendarRevision' IS DISTINCT FROM previous.revision::text OR EXISTS(SELECT 1 FROM dumich_connect.telegram_task_dispatch d WHERE d.tenant_id=t AND d.board_id=b AND d.task_id=previous.task_id) THEN RETURN jsonb_build_object('status','conflict','taskId',previous.task_id);END IF;
   k:=previous.task_id;rev:=previous.revision;
  ELSE
   PERFORM set_config('app.task_plan',(jsonb_build_object('task',k,'board',b,'key',key,'digest',fp,'source','manual','dueDate',day,'criterion',crit,'priority',prio)||CASE WHEN tm IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('dueTime',tm) END)::text,true);
   -- Casting the entire merged JSON document is intentional.
   PERFORM dumich_tasks.create_task(b,k,btrim(n),assigned);
   IF op='calendar' THEN UPDATE dumich_tasks.tasks SET audit_data=audit_data||jsonb_build_object('calendar',cal,'calendarDigest',fp,'calendarRevision','0') WHERE tenant_id=t AND board_id=b AND task_id=k; END IF;
   RETURN jsonb_build_object('status','created','taskId',k,'revision',0);
  END IF;
 END IF;
 SELECT task_id,board_id,status,revision,assignee_id,audit_data INTO previous FROM dumich_tasks.tasks WHERE tenant_id=t AND board_id=b AND task_id=k FOR UPDATE;
 IF NOT FOUND OR previous.revision<>rev OR previous.status NOT IN ('new','in_progress') OR previous.audit_data IS NULL OR EXISTS(SELECT 1 FROM dumich_connect.telegram_task_dispatch d WHERE d.tenant_id=t AND d.board_id=b AND d.task_id=k) THEN RETURN jsonb_build_object('status','conflict'); END IF;
 data:=CASE WHEN previous.audit_data IS NULL THEN NULL ELSE (previous.audit_data-'dueTime')||jsonb_build_object('dueDate',day,'criterion',crit,'priority',prio)||CASE WHEN tm IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('dueTime',tm) END END;
 IF op='calendar' THEN data:=data||jsonb_build_object('calendar',cal,'calendarDigest',fp,'calendarRevision',(rev+1)::text);END IF;
 UPDATE dumich_tasks.tasks SET title=btrim(n),due_at=due,audit_data=data,revision=revision+1 WHERE tenant_id=t AND board_id=b AND task_id=k AND revision=rev RETURNING revision INTO v;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','conflict');END IF;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,CASE WHEN op='calendar' THEN 'task.calendar.update' ELSE 'task.mcp.update' END,now(),a,'success',jsonb_build_object('boardId',b,'taskId',k,'revision',v));
 RETURN jsonb_build_object('status','updated','taskId',k,'revision',v);
END $fn$;
REVOKE ALL ON FUNCTION dumich_tasks.mcp_write_task(uuid,uuid,text,uuid,bigint,text,text,date,text,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_tasks.mcp_write_task(uuid,uuid,text,uuid,bigint,text,text,date,text,text,text,text,jsonb) TO dumich_app_dev;
RESET ROLE;
REVOKE CREATE ON SCHEMA dumich_business FROM dumich_business_writer;
REVOKE CREATE ON SCHEMA dumich_tasks FROM dumich_board_acl;
REVOKE dumich_business_writer,dumich_board_acl FROM CURRENT_USER;
COMMIT;
