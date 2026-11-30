-- 20261201000400_e1_case_status_guard.sql
--
-- E1 H6 — direct pending -> approved/rejected bypasses the workflow.
--
-- RLS allows supervisor+ to UPDATE pending cases, and its WITH CHECK accepts
-- approved/rejected, so a supervisor can PATCH the status directly and skip
-- approve_case/reject_case (and the route-level audit/webhook/push).
--
-- Every status writer was audited: approve_case, reject_case, submit_case,
-- auto_approve_individual, submit_case_operation and the enforce trigger.
-- Status changes into approved/rejected now require a transaction-local GUC
-- set only by approve_case, reject_case and auto_approve_individual.
-- submit_case_operation no longer writes status at all: an update payload that
-- carries a status key is rejected, so submission stays in submit_case and
-- approval/rejection stays in approve_case/reject_case (with their audit,
-- webhook and push side effects). Residents may only write draft/rejected
-- directly; submit_case also reopens a rejected case for resubmission.
--
-- destructive: no — functions/policies replaced, one trigger behaviour added.

CREATE OR REPLACE FUNCTION public.auto_approve_individual()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $function$
BEGIN
  IF NEW.status = 'pending' AND EXISTS (
    SELECT 1 FROM public.tenants
    WHERE id = NEW.tenant_id AND tenant_type = 'individual'
  ) THEN
    PERFORM set_config('app.case_status_rpc', 'approve:' || NEW.id::text, true);
    NEW.status := 'approved';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_case_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $function$
DECLARE
  v_rpc TEXT := current_setting('app.case_status_rpc', true);
  v_action TEXT := split_part(v_rpc, ':', 1);
  v_row TEXT := split_part(v_rpc, ':', 2);
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    -- Direct writes may never enter a final state; only the transition RPCs
    -- (or the individual auto-approve trigger) set the row-bound GUC.
    IF NEW.status = 'approved'
       AND (v_action IS DISTINCT FROM 'approve' OR v_row IS DISTINCT FROM NEW.id::text) THEN
      RAISE EXCEPTION 'status change requires approve_case' USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'rejected'
       AND (v_action IS DISTINCT FROM 'reject' OR v_row IS DISTINCT FROM NEW.id::text) THEN
      RAISE EXCEPTION 'status change requires reject_case' USING ERRCODE = '42501';
    END IF;

    CASE OLD.status
      WHEN 'draft' THEN
        -- Individual tenants auto-approve on submit; the trigger sets the
        -- approve GUC, so this exception is unreachable from a direct write.
        IF NEW.status = 'approved'
           AND EXISTS (
             SELECT 1 FROM public.tenants t
             WHERE t.id = NEW.tenant_id AND t.tenant_type = 'individual'
           ) THEN
          RETURN NEW;
        END IF;
        IF NEW.status NOT IN ('draft', 'pending') THEN
          RAISE EXCEPTION 'Invalid status transition: draft -> %. Allowed: draft, pending', NEW.status;
        END IF;
      WHEN 'pending' THEN
        IF NEW.status NOT IN ('approved', 'rejected') THEN
          RAISE EXCEPTION 'Invalid status transition: pending -> %. Allowed: approved, rejected', NEW.status;
        END IF;
      WHEN 'approved' THEN
        RAISE EXCEPTION 'Invalid status transition: approved is immutable. No transitions allowed.';
      WHEN 'rejected' THEN
        IF NEW.status != 'draft' THEN
          RAISE EXCEPTION 'Invalid status transition: rejected -> %. Allowed: draft', NEW.status;
        END IF;
      ELSE
        RAISE EXCEPTION 'Unknown status: %', OLD.status;
    END CASE;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.approve_case(
  p_entry_id UUID,
  p_supervisor_id UUID,
  p_comment TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_status TEXT;
  v_approval_id UUID;
  v_tenant_id UUID;
  v_profile_id UUID;
BEGIN
  IF get_user_role() NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
    RETURN jsonb_build_object('error', 'Insufficient permissions', 'code', 'forbidden');
  END IF;

  IF p_supervisor_id != auth.uid() THEN
    RETURN jsonb_build_object('error', 'Supervisor ID does not match authenticated user', 'code', 'forbidden');
  END IF;

  -- Resolve the profiles row for the authenticated user. profiles.id is a
  -- surrogate key; auth users link via profiles.user_id = auth.uid().
  SELECT id INTO v_profile_id FROM public.profiles WHERE user_id = auth.uid();
  IF v_profile_id IS NULL THEN
    RETURN jsonb_build_object('error', 'Profile not found for authenticated user', 'code', 'forbidden');
  END IF;

  SELECT status, tenant_id INTO v_status, v_tenant_id
  FROM case_entries
  WHERE id = p_entry_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Case not found', 'code', 'not_found');
  END IF;

  IF v_tenant_id != get_tenant_id() THEN
    RETURN jsonb_build_object('error', 'Case does not belong to your tenant', 'code', 'forbidden');
  END IF;

  IF v_status != 'pending' THEN
    RETURN jsonb_build_object(
      'error', 'Case already reviewed',
      'code', 'already_reviewed',
      'current_status', v_status
    );
  END IF;

  PERFORM set_config('app.case_status_rpc', 'approve:' || p_entry_id::text, true);

  UPDATE case_entries SET status = 'approved' WHERE id = p_entry_id;

  INSERT INTO approval_requests (entry_id, supervisor_id, tenant_id, status, comment, resolved_at)
  VALUES (p_entry_id, v_profile_id, v_tenant_id, 'approved', p_comment, NOW())
  ON CONFLICT (entry_id, supervisor_id)
  DO UPDATE SET
    tenant_id   = EXCLUDED.tenant_id,
    status      = 'approved',
    comment     = EXCLUDED.comment,
    resolved_at = NOW()
  RETURNING id INTO v_approval_id;

  RETURN jsonb_build_object('success', TRUE, 'approval_id', v_approval_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.reject_case(
  p_entry_id UUID,
  p_supervisor_id UUID,
  p_comment TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_status TEXT;
  v_approval_id UUID;
  v_tenant_id UUID;
  v_profile_id UUID;
BEGIN
  IF get_user_role() NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
    RETURN jsonb_build_object('error', 'Insufficient permissions', 'code', 'forbidden');
  END IF;

  IF p_supervisor_id != auth.uid() THEN
    RETURN jsonb_build_object('error', 'Supervisor ID does not match authenticated user', 'code', 'forbidden');
  END IF;

  -- Resolve the profiles row for the authenticated user.
  SELECT id INTO v_profile_id FROM public.profiles WHERE user_id = auth.uid();
  IF v_profile_id IS NULL THEN
    RETURN jsonb_build_object('error', 'Profile not found for authenticated user', 'code', 'forbidden');
  END IF;

  SELECT status, tenant_id INTO v_status, v_tenant_id
  FROM case_entries
  WHERE id = p_entry_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Case not found', 'code', 'not_found');
  END IF;

  IF v_tenant_id != get_tenant_id() THEN
    RETURN jsonb_build_object('error', 'Case does not belong to your tenant', 'code', 'forbidden');
  END IF;

  IF v_status != 'pending' THEN
    RETURN jsonb_build_object(
      'error', 'Case already reviewed',
      'code', 'already_reviewed',
      'current_status', v_status
    );
  END IF;

  PERFORM set_config('app.case_status_rpc', 'reject:' || p_entry_id::text, true);

  UPDATE case_entries SET status = 'rejected' WHERE id = p_entry_id;

  INSERT INTO approval_requests (entry_id, supervisor_id, tenant_id, status, comment, resolved_at)
  VALUES (p_entry_id, v_profile_id, v_tenant_id, 'rejected', p_comment, NOW())
  ON CONFLICT (entry_id, supervisor_id)
  DO UPDATE SET
    tenant_id   = EXCLUDED.tenant_id,
    status      = 'rejected',
    comment     = p_comment,
    resolved_at = NOW()
  RETURNING id INTO v_approval_id;

  RETURN jsonb_build_object('success', TRUE, 'approval_id', v_approval_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.submit_case(p_entry_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_entry   public.case_entries%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_role    text;
  v_status  text;
  v_sub     text;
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

  v_role := COALESCE(v_profile.role, 'resident');

  IF v_profile.id <> v_entry.resident_id
     AND v_role NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
    RAISE EXCEPTION 'you can only submit your own draft cases' USING ERRCODE = '42501';
  END IF;

  IF v_profile.tenant_id <> v_entry.tenant_id THEN
    RAISE EXCEPTION 'cross-tenant submit denied' USING ERRCODE = '42501';
  END IF;

  IF v_entry.status NOT IN ('draft', 'rejected') THEN
    RAISE EXCEPTION 'case is not a draft or rejected (status=%)', v_entry.status USING ERRCODE = '22000';
  END IF;

  SELECT status INTO v_sub FROM public.subscriptions WHERE tenant_id = v_entry.tenant_id LIMIT 1;
  IF v_sub IN ('past_due', 'unpaid') THEN
    RAISE EXCEPTION 'subscription lapsed — case submission disabled' USING ERRCODE = '42501';
  END IF;

  -- Reopen a rejected case first; the transition matrix allows rejected ->
  -- draft, then draft -> pending (which the individual trigger may approve).
  IF v_entry.status = 'rejected' THEN
    UPDATE public.case_entries SET status = 'draft' WHERE id = v_entry.id;
  END IF;

  UPDATE public.case_entries
     SET status = 'pending'
   WHERE id = v_entry.id
  RETURNING status INTO v_status;

  RETURN jsonb_build_object(
    'status', v_status,
    'auto_approved', v_status = 'approved'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_case_operation(
  p_op_id TEXT,
  p_action TEXT,
  p_row_id UUID DEFAULT NULL,
  p_payload JSONB DEFAULT '{}'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_profile_id UUID;
  v_tenant_id UUID;
  v_role TEXT;
  v_status TEXT;
  v_row case_entries;
  v_new_id UUID;
  v_result JSONB;
  v_claim TEXT;
  v_claimed_at TIMESTAMPTZ;
  v_key TEXT;
  v_is_deidentified BOOLEAN;
BEGIN
  IF p_op_id IS NULL OR char_length(p_op_id) < 1 OR char_length(p_op_id) > 64 THEN
    RAISE EXCEPTION 'invalid operation id' USING ERRCODE = 'P0004';
  END IF;
  IF p_action NOT IN ('insert', 'update', 'delete') THEN
    RAISE EXCEPTION 'invalid action' USING ERRCODE = 'P0004';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'invalid payload' USING ERRCODE = 'P0004';
  END IF;

  -- Caller identity from the JWT (never from payload).
  SELECT id, tenant_id, role, COALESCE(status, 'active')
    INTO v_profile_id, v_tenant_id, v_role, v_status
  FROM public.profiles WHERE user_id = auth.uid();
  IF v_profile_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'policy: profile_not_found');
  END IF;
  IF v_status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'policy: account_suspended');
  END IF;

  -- Replay + mutual exclusion: claim the op ID BEFORE doing work. A recorded
  -- result returns untouched (replay-safe). A concurrent duplicate sees
  -- in_progress and retries (never forks a second row). A stale in_progress
  -- claim (crashed worker, > 10 min) is reclaimed by the new worker.
  INSERT INTO public.case_operation_log (op_id, tenant_id, actor_profile_id, action, result)
  VALUES (p_op_id, v_tenant_id, v_profile_id, p_action, '{"success":false,"error":"in_progress"}'::jsonb)
  ON CONFLICT (op_id) DO NOTHING
  RETURNING op_id INTO v_claim;
  IF v_claim IS NULL THEN
    SELECT result, created_at INTO v_result, v_claimed_at
      FROM public.case_operation_log WHERE op_id = p_op_id;
    IF v_result IS NOT NULL AND v_result ->> 'error' = 'in_progress'
       AND NOW() - v_claimed_at > interval '10 minutes' THEN
      UPDATE public.case_operation_log
         SET actor_profile_id = v_profile_id, action = p_action, created_at = NOW()
       WHERE op_id = p_op_id AND result ->> 'error' = 'in_progress';
      IF FOUND THEN
        v_claim := p_op_id;
      ELSE
        SELECT result INTO v_result FROM public.case_operation_log WHERE op_id = p_op_id;
      END IF;
    END IF;
    IF v_claim IS NULL THEN
      IF v_result IS NULL THEN
        v_result := jsonb_build_object('success', false, 'error', 'transient: op_in_progress');
      END IF;
      RETURN v_result;
    END IF;
  END IF;

  -- Single-exit work block: every denial assigns v_result and exits; the
  -- shared finalize below records the op log + audit exactly once, so no
  -- denial can strand the claim in 'in_progress'. Unexpected row errors
  -- (quota/status/PHI triggers, bad casts) are recorded as terminal results
  -- instead of wedging the claim: only a torn connection leaves in_progress
  -- for the 10-minute stale takeover above.
  <<work>> BEGIN
  IF p_action = 'insert' THEN
    -- Unknown keys rejected (client drift fails loudly, not silently).
    FOR v_key IN SELECT jsonb_object_keys(p_payload) LOOP
      IF v_key NOT IN ('template_id','patient_mrn','patient_dob','patient_age_years',
                       'patient_hash','case_date','field_values','status','is_deidentified') THEN
        v_result := jsonb_build_object('success', false, 'error', 'validation: invalid_column:' || v_key);
        EXIT work;
      END IF;
    END LOOP;
    v_is_deidentified := COALESCE((p_payload ->> 'is_deidentified')::boolean, TRUE);
    IF NOT v_is_deidentified AND NOT public.tenant_identifiable_allowed(v_tenant_id) THEN
      v_result := jsonb_build_object('success', false, 'error', 'policy: identifiable_not_permitted');
      EXIT work;
    END IF;
    INSERT INTO public.case_entries (
      tenant_id, resident_id, template_id, patient_mrn, patient_dob,
      patient_age_years, patient_hash, case_date, field_values, status,
      is_deidentified, client_operation_id
    ) VALUES (
      v_tenant_id, v_profile_id,
      NULLIF(p_payload ->> 'template_id', '')::uuid,
      NULLIF(p_payload ->> 'patient_mrn', ''),
      NULLIF(p_payload ->> 'patient_dob', '')::date,
      NULLIF(p_payload ->> 'patient_age_years', '')::int,
      NULLIF(p_payload ->> 'patient_hash', ''),
      COALESCE(NULLIF(p_payload ->> 'case_date', '')::date, CURRENT_DATE),
      COALESCE(p_payload -> 'field_values', '{}'::jsonb),
      COALESCE(p_payload ->> 'status', 'draft'),
      v_is_deidentified,
      p_op_id
    ) RETURNING id INTO v_new_id;
    v_result := jsonb_build_object('success', true, 'id', v_new_id, 'op_id', p_op_id);

  ELSIF p_action = 'update' THEN
    IF p_row_id IS NULL THEN
      v_result := jsonb_build_object('success', false, 'error', 'validation: missing_row_id');
      EXIT work;
    END IF;
    SELECT * INTO v_row FROM public.case_entries
     WHERE id = p_row_id AND tenant_id = v_tenant_id AND deleted_at IS NULL;
    IF NOT FOUND THEN
      v_result := jsonb_build_object('success', false, 'error', 'not_found');
      EXIT work;
    END IF;
    IF v_row.resident_id <> v_profile_id
       AND v_role NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
      v_result := jsonb_build_object('success', false, 'error', 'policy: forbidden');
      EXIT work;
    END IF;
    IF v_row.status = 'approved'
       AND v_role NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
      v_result := jsonb_build_object('success', false, 'error', 'policy: approved_locked');
      EXIT work;
    END IF;
    -- Immutable identity/audit fields can never move through this path.
    FOR v_key IN SELECT jsonb_object_keys(p_payload) LOOP
      IF v_key IN ('id','tenant_id','resident_id','created_at','patient_hash','client_operation_id') THEN
        v_result := jsonb_build_object('success', false, 'error', 'validation: immutable_column:' || v_key);
        EXIT work;
      END IF;
      IF v_key NOT IN ('template_id','patient_mrn','patient_dob','patient_age_years',
                       'case_date','field_values','status','is_deidentified') THEN
        v_result := jsonb_build_object('success', false, 'error', 'validation: invalid_column:' || v_key);
        EXIT work;
      END IF;
    END LOOP;
    -- H6: the offline operation RPC never owns a status transition. Submitting
    -- must go through submit_case (ownership, tenant, subscription and the
    -- rejected-reopen path) and approving/rejecting through approve_case /
    -- reject_case (approval row, webhook, push). Rejecting every status key
    -- also stops an older queued client op from re-opening the bypass.
    IF p_payload ? 'status' THEN
      v_result := jsonb_build_object('success', false, 'error', 'policy: status_requires_submit_rpc');
      EXIT work;
    END IF;

    -- Mode flips are rejected here; the trigger is the second lock.
    IF (p_payload ? 'is_deidentified')
       AND (p_payload ->> 'is_deidentified')::boolean IS DISTINCT FROM v_row.is_deidentified THEN
      v_result := jsonb_build_object('success', false, 'error', 'policy: mode_immutable');
      EXIT work;
    END IF;
    IF (NOT COALESCE(v_row.is_deidentified, TRUE))
       AND NOT public.tenant_identifiable_allowed(v_tenant_id)
       AND ((p_payload ? 'patient_mrn' AND NULLIF(p_payload ->> 'patient_mrn', '') IS DISTINCT FROM v_row.patient_mrn)
            OR (p_payload ? 'patient_dob' AND NULLIF(p_payload ->> 'patient_dob', '')::date IS DISTINCT FROM v_row.patient_dob)) THEN
      v_result := jsonb_build_object('success', false, 'error', 'policy: identifier_locked');
      EXIT work;
    END IF;
    UPDATE public.case_entries SET
      template_id = COALESCE(NULLIF(p_payload ->> 'template_id', '')::uuid, template_id),
      patient_mrn = CASE WHEN p_payload ? 'patient_mrn' THEN NULLIF(p_payload ->> 'patient_mrn', '') ELSE patient_mrn END,
      patient_dob = CASE WHEN p_payload ? 'patient_dob' THEN NULLIF(p_payload ->> 'patient_dob', '')::date ELSE patient_dob END,
      patient_age_years = CASE WHEN p_payload ? 'patient_age_years' THEN NULLIF(p_payload ->> 'patient_age_years', '')::int ELSE patient_age_years END,
      case_date = COALESCE(NULLIF(p_payload ->> 'case_date', '')::date, case_date),
      field_values = COALESCE(p_payload -> 'field_values', field_values),
      updated_at = NOW()
     WHERE id = v_row.id;
    v_result := jsonb_build_object('success', true, 'id', v_row.id, 'op_id', p_op_id);

  ELSE -- delete: real tombstone, idempotent.
    IF p_row_id IS NULL THEN
      v_result := jsonb_build_object('success', false, 'error', 'validation: missing_row_id');
      EXIT work;
    END IF;
    SELECT * INTO v_row FROM public.case_entries
     WHERE id = p_row_id AND tenant_id = v_tenant_id AND deleted_at IS NULL;
    IF NOT FOUND THEN
      IF EXISTS (SELECT 1 FROM public.case_entries
                  WHERE id = p_row_id AND tenant_id = v_tenant_id AND deleted_at IS NOT NULL) THEN
        v_result := jsonb_build_object('success', true, 'already_deleted', true, 'op_id', p_op_id);
      ELSE
        v_result := jsonb_build_object('success', false, 'error', 'not_found');
      END IF;
    ELSE
      IF v_row.resident_id <> v_profile_id
         AND v_role NOT IN ('supervisor', 'director', 'institution_admin', 'admin') THEN
        v_result := jsonb_build_object('success', false, 'error', 'policy: forbidden');
      ELSE
        UPDATE public.case_entries SET deleted_at = NOW() WHERE id = v_row.id;
        v_result := jsonb_build_object('success', true, 'id', v_row.id, 'op_id', p_op_id);
      END IF;
    END IF;
  END IF;
  EXCEPTION WHEN OTHERS THEN
    v_result := jsonb_build_object('success', false, 'error', 'db: ' || LEFT(SQLERRM, 300));
  END; -- <<work>>

  -- Operation log + audit in the same transaction (no swallow). Denials are
  -- recorded too, so replays return the terminal denial instead of retrying.
  UPDATE public.case_operation_log
     SET tenant_id = v_tenant_id, actor_profile_id = v_profile_id, action = p_action,
         row_id = CASE WHEN p_action = 'insert' THEN (v_result ->> 'id')::uuid ELSE p_row_id END,
         result = v_result
   WHERE op_id = p_op_id;

  INSERT INTO public.audit_logs (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES (v_tenant_id, auth.uid(), 'case_' || p_action, 'case_entries',
          COALESCE((v_result ->> 'id')::uuid, p_row_id),
          jsonb_build_object('op_id', p_op_id,
                             'denied', COALESCE((v_result ->> 'success')::boolean, FALSE) = FALSE));

  RETURN v_result;
END;
$$;

-- Lock down the new RPC and RETIRE the dynamic bypass path.

DROP POLICY IF EXISTS "residents update own draft or rejected entries" ON public.case_entries;
CREATE POLICY "residents update own draft or rejected entries" ON public.case_entries
  FOR UPDATE TO authenticated
  USING (
    resident_id = (SELECT id FROM public.profiles WHERE user_id = auth.uid())
    AND tenant_id = get_tenant_id()
    AND status IN ('draft', 'rejected')
    AND deleted_at IS NULL
  )
  WITH CHECK (
    resident_id = (SELECT id FROM public.profiles WHERE user_id = auth.uid())
    AND tenant_id = get_tenant_id()
    AND deleted_at IS NULL
    AND (
      status IN ('draft', 'rejected')
      OR (
        status = 'approved'
        AND EXISTS (
          SELECT 1 FROM public.tenants t
          WHERE t.id = case_entries.tenant_id AND t.tenant_type = 'individual'
        )
      )
    )
  );

REVOKE ALL ON FUNCTION public.submit_case(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_case(uuid) TO authenticated;
