-- Apply only after 035. New decisions use the same RLS, audit and review path as all board tasks.
BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE FUNCTION dumich_tasks.record_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p jsonb; a text:=current_setting('app.actor_id',true); h jsonb;
BEGIN
 IF TG_OP='INSERT' THEN
  p:=nullif(current_setting('app.task_plan',true),'')::jsonb;
  IF p IS NULL OR NEW.source_key IS NOT NULL THEN RETURN NEW; END IF;
  IF p->>'task' IS DISTINCT FROM NEW.task_id::text OR p->>'board' IS DISTINCT FROM NEW.board_id::text
    OR NEW.tenant_id IS DISTINCT FROM current_setting('app.tenant_id',true)
    OR coalesce(p->>'key','') !~ '^decision[.][0-9a-f]{64}$'
    OR coalesce(p->>'digest','') !~ '^[0-9a-f]{64}$'
    OR coalesce(p->>'source','') NOT IN ('message','manual','deviation')
    OR coalesce(p->>'priority','') NOT IN ('normal','high','critical')
    OR length(btrim(coalesce(p->>'criterion',''))) NOT BETWEEN 1 AND 500
    OR coalesce(p->>'dueDate','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR NEW.assignee_id IS NULL THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
  NEW.due_at:=(((p->>'dueDate')::date+1)::timestamp AT TIME ZONE 'Europe/Moscow')-interval '1 second';
  NEW.source_key:=p->>'key';
  NEW.audit_data:=jsonb_build_object('source',p->>'source','sourceRef',p->>'key','digest',p->>'digest','priority',p->>'priority','criterion',p->>'criterion','dueDate',p->>'dueDate');
 ELSIF OLD.source_key IS NULL OR OLD.source_key NOT LIKE 'decision.%' THEN RETURN NEW;
 END IF;
 h:=jsonb_build_object('at',now(),'status',NEW.status,'actor',a,'revision',NEW.revision,'assignee',NEW.assignee_id);
 IF TG_OP='UPDATE' AND NEW.audit_data->'acceptance' IS DISTINCT FROM OLD.audit_data->'acceptance' THEN
  h:=h||jsonb_build_object('review',NEW.audit_data->'acceptance');
 END IF;
 NEW.audit_data:=jsonb_set(NEW.audit_data,'{history}',coalesce(NEW.audit_data->'history','[]'::jsonb)||jsonb_build_array(h));
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION dumich_tasks.record_decision() FROM PUBLIC;
CREATE TRIGGER record_task_decision BEFORE INSERT OR UPDATE OF status,assignee_id ON dumich_tasks.tasks FOR EACH ROW EXECUTE FUNCTION dumich_tasks.record_decision();
COMMIT;
