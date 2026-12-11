-- Phase 0 → 1, Step 1: keep the completion usage ledger write-only for its runtime writer.
--
-- Supabase default privileges granted more than INSERT to service_role, and also granted
-- table access to optional application/CI roles. RLS alone is not sufficient for TRUNCATE
-- (and service_role bypasses RLS), so explicitly revoke the excess table privileges.
--
-- Applied to supremeai-sg-prod / xtvkltzmberxekoamala as migration
-- 20261209200613_completion_usage_ledger_privileges (2026-12-09).

REVOKE ALL ON public.completion_usage FROM service_role;
GRANT INSERT ON public.completion_usage TO service_role;

-- These optional project-specific roles may not exist in other Supabase projects.
DO $acl$
DECLARE
  role_name text;
BEGIN
  FOR role_name IN
    SELECT rolname
    FROM pg_catalog.pg_roles
    WHERE rolname IN ('supremeai_app', 'ci_schema_check_ro')
  LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON public.completion_usage FROM %I', role_name);
  END LOOP;
END;
$acl$;
