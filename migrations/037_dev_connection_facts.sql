-- Read-only connection facts. Apply once after 032. No changes to existing rows.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE ROLE dumich_status_reader NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT dumich_status_reader TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT USAGE ON SCHEMA public,dumich_org,dumich_connect,dumich_telegram TO dumich_status_reader;
GRANT CREATE ON SCHEMA dumich_connect TO dumich_status_reader;
GRANT SELECT(tenant_id,auth_user_id,status,role) ON public.dumrauf_auth_memberships TO dumich_status_reader;
GRANT SELECT(tenant_id,object_id,name,active,company_id) ON dumich_org.objects TO dumich_status_reader;
GRANT SELECT(tenant_id,connection_id,object_id,revision,external_id,provider) ON dumich_connect.connections TO dumich_status_reader;
GRANT SELECT(tenant_id,connection_id,revision,updated_at,period_end) ON dumich_connect.sync_snapshots TO dumich_status_reader;
GRANT SELECT(tenant_id,connection_id,claim_until) ON dumich_connect.schedules TO dumich_status_reader;
GRANT SELECT(tenant_id,connection_id,revision,covered_date) ON dumich_connect.marketing_history_days TO dumich_status_reader;
GRANT SELECT(tenant_id,connection_id,revision,state,updated_at) ON dumich_connect.telegram_webhooks TO dumich_status_reader;
GRANT SELECT(tenant_id,connection_id,revision,object_id,enabled,chat_id) ON dumich_connect.telegram_chat_bindings TO dumich_status_reader;
GRANT SELECT(tenant_id,connection_id,connection_revision,state,sent_at,created_at) ON dumich_connect.telegram_task_dispatch TO dumich_status_reader;
GRANT SELECT(tenant_id,chat_id,received_at) ON dumich_telegram.inbox TO dumich_status_reader;
GRANT SELECT(tenant_id,connection_id,occurred_at,action,outcome,error_code,event_id) ON dumich_connect.events TO dumich_status_reader;
DO $$
DECLARE tab regclass;
BEGIN
 FOREACH tab IN ARRAY ARRAY['public.dumrauf_auth_memberships','dumich_org.objects','dumich_connect.connections','dumich_connect.sync_snapshots','dumich_connect.schedules','dumich_connect.marketing_history_days','dumich_connect.telegram_webhooks','dumich_connect.telegram_chat_bindings','dumich_connect.telegram_task_dispatch','dumich_telegram.inbox','dumich_connect.events']::regclass[] LOOP
  EXECUTE format('CREATE POLICY status_read ON %s FOR SELECT TO dumich_status_reader USING (tenant_id=current_setting(''app.tenant_id'',true))',tab);
 END LOOP;
END $$;
CREATE FUNCTION dumich_connect.connection_facts(filters jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
 closed date:=(now() AT TIME ZONE 'Europe/Moscow')::date-1;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF filters IS NOT NULL THEN
  RETURN (SELECT coalesce(jsonb_agg(row_to_json(log) ORDER BY log.occurred_at DESC,log.event_id DESC),'[]') FROM (
   SELECT e.connection_id,e.occurred_at,e.action,e.outcome,e.error_code,e.event_id
   FROM dumich_connect.events e JOIN dumich_connect.connections c USING(tenant_id,connection_id)
   JOIN dumich_org.objects o USING(tenant_id,object_id)
   WHERE e.tenant_id=t AND o.active AND (filters->>'provider' IS NULL OR c.provider=filters->>'provider')
    AND (filters->>'object' IS NULL OR c.object_id=(filters->>'object')::uuid)
    AND (filters->>'result' IS NULL OR e.outcome=filters->>'result')
    AND (filters->>'days' IS NULL OR e.occurred_at>=now()-make_interval(days=>(filters->>'days')::integer))
   ORDER BY e.occurred_at DESC,e.event_id DESC LIMIT 11 OFFSET least(100000,greatest(0,(filters->>'page')::integer*10))
  ) log);
 END IF;
 RETURN (SELECT coalesce(jsonb_object_agg(c.connection_id,jsonb_build_object(
  'revision',c.revision,'companyId',o.company_id,'syncAt',s.synced,'through',s.last_day,
  'syncing',coalesce(sc.claim_until>now(),false),
  'lastEvent',(SELECT jsonb_build_object('action',e.action,'outcome',e.outcome,'code',e.error_code,'at',e.occurred_at) FROM dumich_connect.events e WHERE e.tenant_id=t AND e.connection_id=c.connection_id ORDER BY e.occurred_at DESC LIMIT 1),
  'coverage',CASE WHEN c.provider='remarked' THEN (SELECT jsonb_build_object('recent',count(*) FILTER(WHERE covered_date BETWEEN closed-29 AND closed),'archive',count(*) FILTER(WHERE covered_date BETWEEN date '2024-01-01' AND closed),'expected',closed-date '2024-01-01'+1) FROM dumich_connect.marketing_history_days h WHERE h.tenant_id=t AND h.connection_id=c.connection_id AND h.revision=c.revision) END,
  'telegram',CASE WHEN c.provider='telegram' THEN jsonb_build_object(
    'registered',coalesce(w.state='active' AND w.revision=c.revision,false),
    'groups',(SELECT coalesce(jsonb_agg(x.name ORDER BY x.name),'[]') FROM dumich_connect.telegram_chat_bindings b JOIN dumich_org.objects x USING(tenant_id,object_id) WHERE b.tenant_id=t AND b.connection_id=c.connection_id AND b.revision=c.revision AND b.enabled AND x.active),
    'receivedAt',(SELECT max(i.received_at) FROM dumich_telegram.inbox i WHERE i.tenant_id=t AND i.received_at>=w.updated_at AND w.revision=c.revision AND w.state='active' AND
     ((i.chat_id=c.external_id AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings b WHERE b.tenant_id=t AND b.chat_id=i.chat_id)) OR EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings b JOIN dumich_org.objects x USING(tenant_id,object_id) WHERE b.tenant_id=t AND b.chat_id=i.chat_id AND b.connection_id=c.connection_id AND b.revision=c.revision AND b.enabled AND x.active))),
    'sentAt',(SELECT max(d.sent_at) FROM dumich_connect.telegram_task_dispatch d WHERE d.tenant_id=t AND d.connection_id=c.connection_id AND d.connection_revision=c.revision AND d.state='sent'),
    'delivery',(SELECT d.state FROM dumich_connect.telegram_task_dispatch d WHERE d.tenant_id=t AND d.connection_id=c.connection_id AND d.connection_revision=c.revision ORDER BY d.created_at DESC LIMIT 1)) END
  )),'{}') FROM dumich_connect.connections c JOIN dumich_org.objects o USING(tenant_id,object_id)
  LEFT JOIN dumich_connect.schedules sc USING(tenant_id,connection_id)
  LEFT JOIN dumich_connect.telegram_webhooks w USING(tenant_id,connection_id)
  LEFT JOIN LATERAL (SELECT max(z.updated_at) synced,max(z.period_end) last_day FROM dumich_connect.sync_snapshots z WHERE z.tenant_id=t AND z.connection_id=c.connection_id AND z.revision=c.revision) s ON true
  WHERE c.tenant_id=t AND o.active);
END $$;
REVOKE ALL ON FUNCTION dumich_connect.connection_facts(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dumich_connect.connection_facts(jsonb) TO dumich_app_dev;
ALTER FUNCTION dumich_connect.connection_facts(jsonb) OWNER TO dumich_status_reader;
REVOKE CREATE ON SCHEMA dumich_connect FROM dumich_status_reader;
REVOKE dumich_status_reader FROM CURRENT_USER;
COMMIT;
