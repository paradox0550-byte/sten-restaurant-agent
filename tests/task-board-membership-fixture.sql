CREATE TABLE public.dumrauf_auth_memberships(auth_user_id text PRIMARY KEY,tenant_id text,role text,status text);
ALTER TABLE public.dumrauf_auth_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dumrauf_auth_memberships FORCE ROW LEVEL SECURITY;
CREATE TABLE public.dumrauf_runtime_audit(tenant_id text,event_type text,occurred_at timestamptz,actor_id text,outcome text,metadata jsonb);
ALTER TABLE public.dumrauf_runtime_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dumrauf_runtime_audit FORCE ROW LEVEL SECURITY;
