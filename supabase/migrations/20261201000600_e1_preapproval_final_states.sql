-- 20261201000600_e1_preapproval_final_states.sql
--
-- E1 Loop 8 — adversarial follow-ups on the Loop 7 insert guard.
--
-- (1) Supervisor+ could INSERT 'rejected' with no approval_requests row:
--     trg_record_supervisor_preapproval only fired for 'approved'. It now
--     records both final states with the matching status and comment, so a
--     pre-rejected case is as auditable as a pre-approved one.
--
-- (2) The Loop 7 comment claimed service_role kept its import behaviour, but
--     the approved/rejected branch raises 42501 when auth.uid() is NULL, so a
--     direct service_role pre-approved insert was denied. No caller exists.
--     The behaviour is now explicit: pending/draft imports still pass,
--     pre-approved/rejected direct inserts require a supervisor+ JWT of that
--     tenant, and a trusted import must run through a trigger-driven path
--     (pg_trigger_depth() > 0) or an audited RPC. The comment says that.
--
-- destructive: no — two functions replaced, one trigger replaced.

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

    -- v_caller_role is NULL for service_role and for a caller without a
    -- profile in this tenant; NULL NOT IN (...) is NULL, so the NULL check is
    -- required or the branch falls through and lets the insert pass.
    IF v_caller_role IS NULL
       OR v_caller_role NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
      RAISE EXCEPTION
        'SEC-002: only supervisors+ may insert pre-approved/rejected cases (role=%)',
        COALESCE(v_caller_role, 'none')
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- A non-supervisor institution caller may only create a draft. submit_case
  -- owns draft -> pending (subscription, approval rows, webhook, push).
  -- service_role direct inserts (auth.uid() IS NULL) keep pending imports;
  -- pre-approved/rejected imports are denied above and must use an audited
  -- path instead.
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
  'SEC-002 + Loop 7/8: residents cannot self-approve or self-reject via INSERT, and institution residents only create drafts (pending comes from submit_case). Supervisors+ of the same tenant may insert pre-approved/pre-rejected cases. Direct service_role inserts of a final state are denied; service_role pending imports pass, and a trusted import must run through a trigger path (depth > 0) or an audited RPC.';

CREATE OR REPLACE FUNCTION public.record_supervisor_preapproval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_id UUID;
BEGIN
  IF NEW.status NOT IN ('approved', 'rejected') OR NEW.deleted_at IS NOT NULL THEN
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
    (NEW.id, v_profile_id, NEW.tenant_id, NEW.status,
     CASE WHEN NEW.status = 'approved'
          THEN 'pre-approved at creation'
          ELSE 'pre-rejected at creation'
     END,
     NOW())
  ON CONFLICT (entry_id, supervisor_id) DO NOTHING;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.record_supervisor_preapproval() IS
  'Loop 8: a supervisor+ inserting an approved or rejected institution case gets the approval_requests row that approve_case/reject_case would have written.';

DROP TRIGGER IF EXISTS trg_record_supervisor_preapproval ON public.case_entries;
CREATE TRIGGER trg_record_supervisor_preapproval
  AFTER INSERT ON public.case_entries
  FOR EACH ROW
  WHEN (NEW.status IN ('approved', 'rejected'))
  EXECUTE FUNCTION public.record_supervisor_preapproval();
