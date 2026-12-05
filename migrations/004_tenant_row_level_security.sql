-- Migration 004: enforce tenant isolation at the database boundary.
-- Apply only after the API runtime has been switched to a non-BYPASSRLS role
-- and all application statements use tenant-scoped transactions.
-- This migration is intentionally additive and preserves all existing rows.

BEGIN;

DO $migration$
DECLARE
  v_table_name text;
  app_tables text[] := ARRAY[
    'dumrauf_runtime_approvals',
    'dumrauf_runtime_audit',
    'dumrauf_tenant_memory',
    'yougile_integration_audit',
    'yougile_structure_approvals',
    'yougile_task_approvals'
  ];
BEGIN
  FOREACH v_table_name IN ARRAY app_tables LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND information_schema.columns.table_name = v_table_name
        AND column_name = 'tenant_id'
    ) THEN
      RAISE EXCEPTION 'Required tenant_id column missing from public.%', v_table_name;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', v_table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I
       USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))
       WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))',
      v_table_name
    );
  END LOOP;
END
$migration$;

COMMIT;
