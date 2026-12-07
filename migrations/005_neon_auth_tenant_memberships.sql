-- Migration 005: bind verified Neon Auth users to server-owned tenants and roles.
-- Membership writes are intentionally administrative; the API receives SELECT only
-- for the currently authenticated subject via app.auth_user_id.

BEGIN;

CREATE TABLE IF NOT EXISTS public.dumrauf_auth_memberships (
  auth_user_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'analyst', 'viewer')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by text
);

CREATE INDEX IF NOT EXISTS dumrauf_auth_memberships_tenant_idx
  ON public.dumrauf_auth_memberships (tenant_id);

ALTER TABLE public.dumrauf_auth_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dumrauf_auth_memberships FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS auth_membership_self_read ON public.dumrauf_auth_memberships;
CREATE POLICY auth_membership_self_read
  ON public.dumrauf_auth_memberships
  FOR SELECT
  USING (auth_user_id = NULLIF(current_setting('app.auth_user_id', true), ''));

DROP POLICY IF EXISTS auth_membership_tenant_read ON public.dumrauf_auth_memberships;
CREATE POLICY auth_membership_tenant_read
  ON public.dumrauf_auth_memberships
  FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

COMMIT;
