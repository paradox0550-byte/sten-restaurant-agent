-- Group activity, metadata only. No ordinary message body or history.
-- Apply before publishing the new webhook. No backfill of unknown incoming times.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog;
CREATE TABLE dumich_connect.telegram_group_activity(
 tenant_id text NOT NULL,connection_id uuid NOT NULL,chat_id text NOT NULL,
 last_message_id numeric(20,0) NOT NULL CHECK(last_message_id>0),last_incoming_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,connection_id,chat_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES dumich_connect.connections(tenant_id,connection_id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,chat_id) REFERENCES dumich_telegram.chats(tenant_id,chat_id) ON DELETE CASCADE
);
ALTER TABLE dumich_connect.telegram_group_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_connect.telegram_group_activity FORCE ROW LEVEL SECURITY;
REVOKE ALL ON dumich_connect.telegram_group_activity FROM PUBLIC,dumich_app_dev;
GRANT SELECT,INSERT,UPDATE ON dumich_connect.telegram_group_activity TO dumich_connect_webhook;
CREATE POLICY activity_webhook ON dumich_connect.telegram_group_activity TO dumich_connect_webhook USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
GRANT SELECT(tenant_id,connection_id,chat_id,last_incoming_at) ON dumich_connect.telegram_group_activity TO dumich_status_reader;
CREATE POLICY activity_status ON dumich_connect.telegram_group_activity FOR SELECT TO dumich_status_reader USING(tenant_id=current_setting('app.tenant_id',true));
GRANT SELECT(tenant_id,chat_id,enabled,notice_confirmed) ON dumich_telegram.chats TO dumich_status_reader;
CREATE POLICY activity_chat_status ON dumich_telegram.chats FOR SELECT TO dumich_status_reader USING(tenant_id=current_setting('app.tenant_id',true));
GRANT SELECT(enabled,state) ON dumich_connect.connections TO dumich_status_reader;
CREATE OR REPLACE FUNCTION dumich_connect.accept_telegram(k uuid,digest text,c text,m text,u text,d text,p text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text;
BEGIN
 SELECT w.tenant_id INTO t FROM dumich_connect.telegram_webhooks w
 JOIN dumich_connect.connections x ON x.tenant_id=w.tenant_id AND x.connection_id=w.connection_id
 JOIN dumich_org.objects o ON o.tenant_id=x.tenant_id AND o.object_id=x.object_id
 JOIN dumich_telegram.chats ch ON ch.tenant_id=x.tenant_id AND ch.chat_id=c
 WHERE w.connection_id=k AND w.secret_digest=digest AND w.state='active' AND w.revision=x.revision
 AND x.provider='telegram' AND x.enabled AND x.state='verified' AND o.active AND ch.enabled AND ch.notice_confirmed
 AND ((x.external_id=c AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings blocked WHERE blocked.tenant_id=x.tenant_id AND blocked.chat_id=c)) OR EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings b WHERE b.tenant_id=x.tenant_id AND b.connection_id=k AND b.chat_id=c AND b.revision=x.revision AND b.enabled AND EXISTS(SELECT 1 FROM dumich_org.objects target WHERE target.tenant_id=b.tenant_id AND target.object_id=b.object_id AND target.active)));
 IF t IS NULL THEN RETURN false; END IF;
 IF m IS NULL OR u IS NULL OR m !~ '^[0-9]{1,20}
 PERFORM set_config('app.tenant_id',t,true);
 INSERT INTO dumich_connect.telegram_group_activity(tenant_id,connection_id,chat_id,last_message_id,last_incoming_at) VALUES(t,k,c,m::numeric,clock_timestamp())
 ON CONFLICT(tenant_id,connection_id,chat_id) DO UPDATE SET last_message_id=excluded.last_message_id,last_incoming_at=greatest(telegram_group_activity.last_incoming_at,excluded.last_incoming_at) WHERE excluded.last_message_id>telegram_group_activity.last_message_id;
 IF d IS NOT NULL THEN
  INSERT INTO dumich_telegram.inbox(tenant_id,chat_id,message_id,update_id,department,priority) VALUES(t,c,m,u,d,p) ON CONFLICT DO NOTHING;
 END IF;
 RETURN true;
END $$;
 OR u !~ '^[0-9]{1,20}
 PERFORM set_config('app.tenant_id',t,true);
 INSERT INTO dumich_telegram.inbox(tenant_id,chat_id,message_id,update_id,department,priority) VALUES(t,c,m,u,d,p) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
 OR m::numeric<=0 OR (d IS NULL)<>(p IS NULL) OR (d IS NOT NULL AND (d NOT IN ('safety','engineering','kitchen','service','warehouse','people','bar') OR p NOT IN ('urgent','normal'))) THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 PERFORM set_config('app.tenant_id',t,true);
 INSERT INTO dumich_telegram.inbox(tenant_id,chat_id,message_id,update_id,department,priority) VALUES(t,c,m,u,d,p) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION dumich_connect.connection_facts(filters jsonb DEFAULT NULL) RETURNS jsonb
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
    'lastIncomingAt',ga.incoming,'lastIssueAt',ga.issue,'groupActivity',coalesce(ga.groups,'[]'::jsonb),
    'receivedAt',(SELECT max(i.received_at) FROM dumich_telegram.inbox i WHERE i.tenant_id=t AND i.received_at>=w.updated_at AND w.revision=c.revision AND w.state='active' AND
     ((i.chat_id=c.external_id AND NOT EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings b WHERE b.tenant_id=t AND b.chat_id=i.chat_id)) OR EXISTS(SELECT 1 FROM dumich_connect.telegram_chat_bindings b JOIN dumich_org.objects x USING(tenant_id,object_id) WHERE b.tenant_id=t AND b.chat_id=i.chat_id AND b.connection_id=c.connection_id AND b.revision=c.revision AND b.enabled AND x.active))),
    'sentAt',(SELECT max(d.sent_at) FROM dumich_connect.telegram_task_dispatch d WHERE d.tenant_id=t AND d.connection_id=c.connection_id AND d.connection_revision=c.revision AND d.state='sent'),
    'delivery',(SELECT d.state FROM dumich_connect.telegram_task_dispatch d WHERE d.tenant_id=t AND d.connection_id=c.connection_id AND d.connection_revision=c.revision ORDER BY d.created_at DESC LIMIT 1)) END
  )),'{}') FROM dumich_connect.connections c JOIN dumich_org.objects o USING(tenant_id,object_id)
  LEFT JOIN dumich_connect.schedules sc USING(tenant_id,connection_id)
  LEFT JOIN dumich_connect.telegram_webhooks w USING(tenant_id,connection_id)
  LEFT JOIN LATERAL (
   SELECT max(v.incoming) incoming,max(v.issue) issue,jsonb_agg(jsonb_build_object('chatSuffix',right(v.chat_id,4),'objectName',v.name,'primary',v.is_primary,'lastIncomingAt',v.incoming,'lastIssueAt',v.issue) ORDER BY v.is_primary DESC,v.name,v.chat_id) groups
   FROM (
    SELECT ch.chat_id,coalesce(target.name,o.name) name,b.chat_id IS NULL AS is_primary,a0.last_incoming_at AS incoming,
      (SELECT max(i.received_at) FROM dumich_telegram.inbox i WHERE i.tenant_id=t AND i.chat_id=ch.chat_id) issue
    FROM dumich_telegram.chats ch
    LEFT JOIN dumich_connect.telegram_chat_bindings b ON b.tenant_id=t AND b.chat_id=ch.chat_id
    LEFT JOIN dumich_org.objects target ON target.tenant_id=t AND target.object_id=b.object_id
    LEFT JOIN dumich_connect.telegram_group_activity a0 ON a0.tenant_id=t AND a0.connection_id=c.connection_id AND a0.chat_id=ch.chat_id
    WHERE c.provider='telegram' AND c.enabled AND c.state='verified' AND w.state='active' AND w.revision=c.revision AND ch.tenant_id=t AND ch.enabled AND ch.notice_confirmed
      AND ((ch.chat_id=c.external_id AND b.chat_id IS NULL) OR (b.connection_id=c.connection_id AND b.revision=c.revision AND b.enabled AND target.active))
   ) v
  ) ga ON true
  LEFT JOIN LATERAL (SELECT max(z.updated_at) synced,max(z.period_end) last_day FROM dumich_connect.sync_snapshots z WHERE z.tenant_id=t AND z.connection_id=c.connection_id AND z.revision=c.revision) s ON true
  WHERE c.tenant_id=t AND o.active);
END $$;

COMMIT;
