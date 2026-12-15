-- 20261203000400_core_tenant_active_guard.sql
--
-- CORE loop 5 — a suspended or archived tenant cannot write the case workflow.
--
-- Before this migration `tenants.status` was enforced only in the web submit
-- core (submitDraftEntry). A resident could still INSERT a draft through
-- PostgREST, call submit_case directly (the Expo fallback does), and a
-- supervisor could approve/reject a pending case, all inside a suspended or
-- archived tenant. CORE-1 G4 recorded the gap.
--
-- Fix: one BEFORE INSERT OR UPDATE OF status trigger on case_entries requires
-- the tenant to be active for the write that starts or moves the workflow.
-- Draft edits that keep the status are not blocked, so an archived tenant's
-- records remain readable/repairable by the retention paths.
--
-- destructive: no — one trigger function, one trigger. No column or policy
-- changes.
--
-- Down migration (manual):
--   DROP TRIGGER IF EXISTS trg_enforce_tenant_active_case_write ON public.case_entries;
--   DROP FUNCTION IF EXISTS public.enforce_tenant_active_case_write();

CREATE OR REPLACE FUNCTION public.enforce_tenant_active_case_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_status text;
BEGIN
  -- Only the write that starts a case or moves its status is a workflow act.
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT status INTO v_status FROM public.tenants WHERE id = NEW.tenant_id;
    IF v_status IS NOT NULL AND v_status <> 'active' THEN
      RAISE EXCEPTION 'Tenant is %: case workflow is disabled', v_status
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

DROP TRIGGER IF EXISTS trg_enforce_tenant_active_case_write ON public.case_entries;
CREATE TRIGGER trg_enforce_tenant_active_case_write
  BEFORE INSERT OR UPDATE OF status ON public.case_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_tenant_active_case_write();
