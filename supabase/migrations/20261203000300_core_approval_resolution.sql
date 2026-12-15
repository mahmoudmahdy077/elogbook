-- 20261203000300_core_approval_resolution.sql
--
-- CORE loop 3 — one decision resolves the review queue, and a resubmission
-- opens a fresh one.
--
-- Two defects from CORE-1:
--   G3: approve_case/reject_case upserted only the acting supervisor's row, so
--       every other supervisor's row stayed 'pending' forever. That polluted
--       the case history and the request-verification existence check.
--   A rejected case that is resubmitted kept the previous cycle's rows, and
--       the submit core's plain INSERT then hit the unique
--       (entry_id, supervisor_id) index, so the new cycle had no pending rows.
--
-- Fix: an AFTER UPDATE trigger resolves every still-pending row for a case
-- when it reaches approved/rejected, and a SECURITY DEFINER RPC lets the
-- submitting resident (or a privileged caller) reset the queue for a new
-- cycle without granting residents a broad UPDATE policy on approval_requests.
--
-- destructive: no — one trigger, two functions. No column or policy changes.
--
-- Down migration (manual):
--   DROP TRIGGER IF EXISTS trg_resolve_approval_queue ON public.case_entries;
--   DROP FUNCTION IF EXISTS public.resolve_approval_queue();
--   DROP FUNCTION IF EXISTS public.ensure_pending_approvals(uuid);

-- ---------------------------------------------------------------------------
-- 1. One decision resolves the queue.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resolve_approval_queue()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.status IN ('approved', 'rejected')
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.approval_requests
       SET status = NEW.status,
           resolved_at = now(),
           comment = COALESCE(comment, 'Resolved when another reviewer decided the case.')
     WHERE entry_id = NEW.id
       AND status = 'pending';
  END IF;
  RETURN NULL;
END
$function$;

DROP TRIGGER IF EXISTS trg_resolve_approval_queue ON public.case_entries;
CREATE TRIGGER trg_resolve_approval_queue
  AFTER UPDATE OF status ON public.case_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.resolve_approval_queue();

-- ---------------------------------------------------------------------------
-- 2. Resubmission opens a fresh approval queue.
--
-- The submit core already knows the case and the tenant; this function puts
-- the row creation in one place so a resubmission can reset last cycle's rows
-- instead of failing on the unique index. Caller must be the resident owner or
-- a privileged member of the same tenant, and the case must be pending.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_pending_approvals(p_entry_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_entry public.case_entries%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_entry
  FROM public.case_entries
  WHERE id = p_entry_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'case not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = auth.uid() LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile not found' USING ERRCODE = '42501';
  END IF;

  IF v_profile.tenant_id <> v_entry.tenant_id THEN
    RAISE EXCEPTION 'cross-tenant approval queue denied' USING ERRCODE = '42501';
  END IF;

  IF v_profile.id <> v_entry.resident_id
     AND v_profile.role NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
    RAISE EXCEPTION 'not allowed to create approval requests' USING ERRCODE = '42501';
  END IF;

  IF v_entry.status <> 'pending' THEN
    RAISE EXCEPTION 'case is not pending' USING ERRCODE = '22000';
  END IF;

  INSERT INTO public.approval_requests (entry_id, supervisor_id, tenant_id, status, comment, resolved_at)
  SELECT v_entry.id, p.id, v_entry.tenant_id, 'pending', NULL, NULL
  FROM public.profiles p
  WHERE p.tenant_id = v_entry.tenant_id
    AND p.role IN ('supervisor', 'director')
  ON CONFLICT (entry_id, supervisor_id)
  DO UPDATE SET
    status = 'pending',
    tenant_id = EXCLUDED.tenant_id,
    comment = NULL,
    resolved_at = NULL,
    requested_at = now();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$function$;

REVOKE ALL ON FUNCTION public.ensure_pending_approvals(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_pending_approvals(uuid) TO authenticated;
