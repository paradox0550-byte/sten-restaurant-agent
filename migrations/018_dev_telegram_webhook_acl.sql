BEGIN;
SET LOCAL search_path=pg_catalog;
CREATE ROLE dumich_telegram_worker NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA dumich_telegram,dumich_tasks,public TO dumich_telegram_worker;
GRANT USAGE ON SCHEMA dumich_telegram TO dumich_app_dev;
GRANT SELECT,INSERT,UPDATE ON dumich_telegram.chats,dumich_telegram.routes,dumich_telegram.inbox TO dumich_telegram_worker;
GRANT SELECT,INSERT ON dumich_telegram.task_links TO dumich_telegram_worker;
CREATE POLICY tg_chats_worker ON dumich_telegram.chats FOR ALL TO dumich_telegram_worker USING (true) WITH CHECK (true);
CREATE POLICY tg_routes_worker ON dumich_telegram.routes FOR ALL TO dumich_telegram_worker USING (tenant_id=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY tg_inbox_worker ON dumich_telegram.inbox FOR ALL TO dumich_telegram_worker USING (tenant_id=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY tg_links_worker ON dumich_telegram.task_links FOR ALL TO dumich_telegram_worker USING (tenant_id=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
GRANT SELECT(tenant_id,auth_user_id,role,status) ON public.dumrauf_auth_memberships TO dumich_telegram_worker;
CREATE POLICY tg_membership ON public.dumrauf_auth_memberships FOR SELECT TO dumich_telegram_worker USING (tenant_id=current_setting('app.tenant_id',true));
GRANT SELECT ON dumich_tasks.members TO dumich_telegram_worker;
CREATE POLICY tg_board_members ON dumich_tasks.members FOR SELECT TO dumich_telegram_worker USING (tenant_id=current_setting('app.tenant_id',true));
GRANT INSERT ON dumich_tasks.tasks TO dumich_telegram_worker;
CREATE POLICY tg_task_insert ON dumich_tasks.tasks FOR INSERT TO dumich_telegram_worker WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
GRANT INSERT(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) ON public.dumrauf_runtime_audit TO dumich_telegram_worker;
CREATE POLICY tg_audit ON public.dumrauf_runtime_audit FOR INSERT TO dumich_telegram_worker WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
CREATE FUNCTION dumich_telegram.configure_chat(c text,e boolean,notice boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) OR (e AND NOT notice) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 INSERT INTO dumich_telegram.chats(tenant_id,chat_id,enabled,notice_confirmed) VALUES(t,c,e,notice) ON CONFLICT(tenant_id,chat_id) DO UPDATE SET enabled=excluded.enabled,notice_confirmed=excluded.notice_confirmed;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'telegram.chat.configure',now(),a,'success',jsonb_build_object('chatId',c,'enabled',e));
END $$;
CREATE FUNCTION dumich_telegram.configure_route(c text,d text,b uuid,m text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) OR NOT EXISTS(SELECT 1 FROM dumich_tasks.members WHERE tenant_id=t AND board_id=b AND actor_id=a AND role='owner') OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=m AND status='active') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 INSERT INTO dumich_telegram.routes(tenant_id,chat_id,department,board_id,manager_id) VALUES(t,c,d,b,m) ON CONFLICT(tenant_id,chat_id,department) DO UPDATE SET board_id=excluded.board_id,manager_id=excluded.manager_id;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'telegram.route.configure',now(),a,'success',jsonb_build_object('chatId',c,'department',d,'boardId',b));
END $$;
CREATE FUNCTION dumich_telegram.accept_message(c text,m text,u text,d text,p text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text;
BEGIN
 SELECT tenant_id INTO t FROM dumich_telegram.chats WHERE chat_id=c AND enabled AND notice_confirmed;
 IF t IS NULL THEN RETURN; END IF;
 PERFORM set_config('app.tenant_id',t,true);
 INSERT INTO dumich_telegram.inbox(tenant_id,chat_id,message_id,update_id,department,priority) VALUES(t,c,m,u,d,p) ON CONFLICT DO NOTHING;
END $$;
CREATE FUNCTION dumich_telegram.approve_message(c text,m text,k uuid,n text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t text:=current_setting('app.tenant_id',true); a text:=current_setting('app.actor_id',true); item record; route record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=a AND status='active' AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO item FROM dumich_telegram.inbox WHERE tenant_id=t AND chat_id=c AND message_id=m AND review_status='pending' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Candidate unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO route FROM dumich_telegram.routes WHERE tenant_id=t AND chat_id=c AND department=item.department;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM dumich_telegram.chats WHERE tenant_id=t AND chat_id=c AND enabled AND notice_confirmed) OR NOT EXISTS(SELECT 1 FROM dumich_tasks.members WHERE tenant_id=t AND board_id=route.board_id AND actor_id=a AND role='owner') OR NOT EXISTS(SELECT 1 FROM public.dumrauf_auth_memberships WHERE tenant_id=t AND auth_user_id=route.manager_id AND status='active') THEN RAISE EXCEPTION 'Route unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO dumich_tasks.tasks(tenant_id,board_id,task_id,title,assignee_id,due_at) VALUES(t,route.board_id,k,n,route.manager_id,now()+CASE WHEN item.priority='urgent' THEN interval '15 minutes' ELSE interval '60 minutes' END);
 INSERT INTO dumich_telegram.task_links VALUES(t,c,m,route.board_id,k);
 UPDATE dumich_telegram.inbox SET review_status='accepted' WHERE tenant_id=t AND chat_id=c AND message_id=m;
 INSERT INTO public.dumrauf_runtime_audit(tenant_id,event_type,occurred_at,actor_id,outcome,metadata) VALUES(t,'telegram.task.approve',now(),a,'success',jsonb_build_object('taskId',k,'boardId',route.board_id));
END $$;
ALTER FUNCTION dumich_telegram.configure_chat(text,boolean,boolean) OWNER TO dumich_telegram_worker;
ALTER FUNCTION dumich_telegram.configure_route(text,text,uuid,text) OWNER TO dumich_telegram_worker;
ALTER FUNCTION dumich_telegram.accept_message(text,text,text,text,text) OWNER TO dumich_telegram_worker;
ALTER FUNCTION dumich_telegram.approve_message(text,text,uuid,text) OWNER TO dumich_telegram_worker;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dumich_telegram FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA dumich_telegram TO dumich_app_dev;
GRANT SELECT ON dumich_telegram.chats,dumich_telegram.routes,dumich_telegram.inbox TO dumich_app_dev;
CREATE POLICY tg_chat_read ON dumich_telegram.chats FOR SELECT TO dumich_app_dev USING (tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY tg_route_read ON dumich_telegram.routes FOR SELECT TO dumich_app_dev USING (tenant_id=current_setting('app.tenant_id',true));
CREATE POLICY tg_inbox_read ON dumich_telegram.inbox FOR SELECT TO dumich_app_dev USING (tenant_id=current_setting('app.tenant_id',true));
COMMIT;
