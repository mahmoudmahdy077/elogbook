-- 20261201000500_e1_insert_and_storage_hardening.sql
--
-- E1 Loop 7 — the INSERT and storage-owner gaps left after the H6 status guard.
--
-- (a) A resident could INSERT a case as 'pending' (directly or through
--     submit_case_operation), so it entered the supervisor queue without
--     submit_case's subscription check, approval_requests rows, webhook and
--     push. SEC-002 (20260826190000) already blocks 'approved'/'rejected'
--     inserts by non-supervisors and 00055 blocks lapsed institution tenants,
--     so only pending was still open. Non-supervisor inserts now land as
--     'draft'; only submit_case moves a case to 'pending'. Individual tenants
--     keep their auto-approve path (auto_approve_individual runs first).
--
-- (b) The deliberate supervisor pre-approved INSERT (web cases/new and
--     QuickAddCase for supervisor+) stayed allowed but wrote no
--     approval_requests row, so the case had an approval decision with no
--     record. The insert stays allowed and an AFTER INSERT trigger writes the
--     approved row for the inserting supervisor. service_role / trigger import
--     paths (no auth.uid()) are left to their own audited flows.
--
-- (c) case_att_update_owner's USING clause was owner-scoped but its WITH CHECK
--     only checked the tenant folder, so a resident could rename their own
--     object into another resident's case folder and then read/overwrite it.
--     The check now mirrors the SELECT predicate.
--
-- destructive: no — two functions replaced, one function and trigger added,
-- one storage policy replaced.

-- ---------------------------------------------------------------------------
-- (a) institution residents may only create drafts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_case_insert_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role TEXT;
  v_tenant_type TEXT;
BEGIN
  SELECT tenant_type INTO v_tenant_type
    FROM public.tenants WHERE id = NEW.tenant_id;

  IF v_tenant_type = 'individual' THEN
    RETURN NEW; -- auto_approve_individual already set approved
  END IF;

  IF NEW.status IN ('approved', 'rejected', 'acknowledged') THEN
    SELECT role INTO v_caller_role
      FROM public.profiles
     WHERE user_id = auth.uid()
       AND tenant_id = NEW.tenant_id
     LIMIT 1;

    IF v_caller_role NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
      RAISE EXCEPTION
        'SEC-002: only supervisors+ may insert pre-approved/rejected cases (role=%)',
        COALESCE(v_caller_role, 'none')
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Loop 7: an institution resident may not create a queued case directly.
  -- submit_case owns draft -> pending (and its subscription, approval-row,
  -- webhook and push side effects). service_role (auth.uid() IS NULL) keeps
  -- its own audited import behaviour.
  IF NEW.status = 'pending' THEN
    SELECT role INTO v_caller_role
      FROM public.profiles
     WHERE user_id = auth.uid()
       AND tenant_id = NEW.tenant_id
     LIMIT 1;

    IF auth.uid() IS NOT NULL
       AND COALESCE(v_caller_role, 'resident')
           NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
      NEW.status := 'draft';
    END IF;
  END IF;

  IF NEW.status NOT IN ('pending', 'draft') THEN
    NEW.status := 'draft';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_case_insert_status() IS
  'SEC-002 + Loop 7: INSERT-side guard for the case status state machine. Residents cannot self-approve via INSERT and institution residents only create drafts (pending comes from submit_case). Supervisors+ of the same tenant may insert pre-approved cases. Individual tenants auto-approve as before.';

-- ---------------------------------------------------------------------------
-- (b) record the approval row for a supervisor pre-approved insert
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_supervisor_preapproval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_id UUID;
BEGIN
  IF NEW.status <> 'approved' OR NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tenants
     WHERE id = NEW.tenant_id AND tenant_type = 'institution'
  ) THEN
    RETURN NEW;
  END IF;

  -- Only a real supervisor+ caller is recorded; service_role/imports and
  -- the individual auto-approve trigger have no supervisor profile here.
  SELECT id INTO v_profile_id
    FROM public.profiles
   WHERE user_id = auth.uid()
     AND tenant_id = NEW.tenant_id
     AND role IN ('supervisor', 'director', 'institution_admin', 'admin')
   LIMIT 1;

  IF v_profile_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.approval_requests
    (entry_id, supervisor_id, tenant_id, status, comment, resolved_at)
  VALUES
    (NEW.id, v_profile_id, NEW.tenant_id, 'approved',
     'pre-approved at creation', NOW())
  ON CONFLICT (entry_id, supervisor_id) DO NOTHING;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.record_supervisor_preapproval() IS
  'Loop 7: a supervisor+ inserting an approved institution case gets the approval_requests row that approve_case would have written.';

DROP TRIGGER IF EXISTS trg_record_supervisor_preapproval ON public.case_entries;
CREATE TRIGGER trg_record_supervisor_preapproval
  AFTER INSERT ON public.case_entries
  FOR EACH ROW
  WHEN (NEW.status = 'approved')
  EXECUTE FUNCTION public.record_supervisor_preapproval();

-- ---------------------------------------------------------------------------
-- (c) storage UPDATE must stay inside the caller's own case folder
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS case_att_update_owner ON storage.objects;
CREATE POLICY case_att_update_owner ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'case-attachments'
    AND (storage.foldername(name))[1] = public.current_tenant_slug()
    AND (
      public.get_user_role() IN ('supervisor', 'director', 'institution_admin', 'admin')
      OR (storage.foldername(name))[2] IN (
        SELECT ce.id::text
        FROM public.case_entries ce
        JOIN public.profiles p ON p.id = ce.resident_id
        WHERE p.user_id = auth.uid()
      )
    )
  )
  WITH CHECK (
    bucket_id = 'case-attachments'
    AND (storage.foldername(name))[1] = public.current_tenant_slug()
    AND (
      public.get_user_role() IN ('supervisor', 'director', 'institution_admin', 'admin')
      OR (storage.foldername(name))[2] IN (
        SELECT ce.id::text
        FROM public.case_entries ce
        JOIN public.profiles p ON p.id = ce.resident_id
        WHERE p.user_id = auth.uid()
      )
    )
  );
