-- ============================================================================
-- 20261215010000_f4_phi_column_lockdown.sql
--
-- F4 (CORE-FINAL owner decision, high): authenticated users (supervisor+ and
-- residents) could SELECT raw patient_mrn / patient_dob from case_entries
-- directly through PostgREST, bypassing the masked UI and the audited
-- POST /api/[tenant]/cases/[id]/phi-reveal route. 20261028000000 grants
-- `ALL ON ALL TABLES` to authenticated and RLS only restricts rows, not columns.
--
-- Fix: replace the table-level SELECT grant on case_entries with column-level
-- SELECT grants for every non-PHI column. Raw PHI is only returned by
-- public.reveal_case_phi(), a SECURITY DEFINER RPC that resolves the caller
-- from auth.uid(), enforces the same tenant/owner/supervisor+ visibility as
-- RLS, and writes the immutable phi_view audit row before returning the values.
-- Masked display values (masked MRN / masked DOB / has_phi) come from
-- public.get_case_phi_display(), which applies the same visibility rules and
-- never returns raw patient_mrn / patient_dob.
--
-- Writes are unchanged: INSERT/UPDATE privileges and RLS still govern case
-- creation and edits (the forms send patient_mrn / patient_dob in UPDATE/INSERT
-- payloads, which do not require SELECT privilege on those columns).
--
-- ROLLBACK (revert the app changes in the same deployment):
--   BEGIN;
--   GRANT SELECT ON public.case_entries TO authenticated;
--   REVOKE ALL ON FUNCTION public.reveal_case_phi(uuid) FROM authenticated, service_role;
--   DROP FUNCTION IF EXISTS public.reveal_case_phi(uuid);
--   REVOKE ALL ON FUNCTION public.get_case_phi_display(uuid[]) FROM authenticated, service_role;
--   DROP FUNCTION IF EXISTS public.get_case_phi_display(uuid[]);
--   COMMIT;
--   If only the grant must be relaxed in an incident, the two RPCs are
--   additive and can remain in place.
--
-- destructive: no table or row is deleted; the column grant is narrowed.
-- ============================================================================

-- 1. Narrow case_entries SELECT from table-level to explicit non-PHI columns.
REVOKE SELECT ON public.case_entries FROM anon, authenticated;
GRANT SELECT (
  id,
  tenant_id,
  resident_id,
  template_id,
  case_date,
  field_values,
  status,
  created_at,
  updated_at,
  patient_age_years,
  patient_hash,
  accreditation_mappings,
  is_deidentified,
  deleted_at,
  procedure_codes,
  canmeds_roles,
  client_operation_id
) ON public.case_entries TO authenticated;
-- Keep service_role's existing privileges untouched (bypass/RLS path).

-- 2. Masked display projection: no raw PHI, same visibility rules as RLS.
CREATE OR REPLACE FUNCTION public.get_case_phi_display(p_case_ids uuid[])
RETURNS TABLE (
  entry_id uuid,
  mrn_masked text,
  dob_masked text,
  has_phi boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_uid LIMIT 1;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_profile.status IS NOT NULL AND v_profile.status <> 'active' THEN
    RETURN;
  END IF;
  -- Keep the RPC's authority identical to the RLS policies: a stale JWT
  -- whose tenant/role claims disagree with the current profile is denied.
  IF v_profile.tenant_id IS DISTINCT FROM public.get_tenant_id()
     OR v_profile.role IS DISTINCT FROM public.get_user_role() THEN
    RETURN;
  END IF;
  IF p_case_ids IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    CASE
      WHEN c.patient_mrn IS NULL THEN NULL
      WHEN char_length(c.patient_mrn) <= 4 THEN repeat('*', char_length(c.patient_mrn))
      ELSE '***-**-' || right(c.patient_mrn, 4)
    END,
    CASE
      WHEN c.patient_dob IS NULL THEN NULL
      WHEN char_length(c.patient_dob::text) <= 5 THEN repeat('*', char_length(c.patient_dob::text))
      ELSE '****-**-' || right(c.patient_dob::text, 2)
    END,
    (c.patient_mrn IS NOT NULL OR c.patient_dob IS NOT NULL)
  FROM public.case_entries c
  WHERE c.id = ANY(p_case_ids)
    AND c.tenant_id = v_profile.tenant_id
    AND c.deleted_at IS NULL
    AND (
      (v_profile.role = 'resident' AND c.resident_id = v_profile.id)
      OR v_profile.role IN ('supervisor', 'director', 'institution_admin', 'admin')
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_case_phi_display(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_case_phi_display(uuid[]) TO authenticated, service_role;

-- 3. Audited reveal: enforces tenant/owner/supervisor+ visibility, writes the
--    phi_view audit row in the same transaction, then returns raw PHI.
CREATE OR REPLACE FUNCTION public.reveal_case_phi(p_case_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_row public.case_entries%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_uid LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile not found' USING ERRCODE = '42501';
  END IF;
  IF v_profile.status IS NOT NULL AND v_profile.status <> 'active' THEN
    RAISE EXCEPTION 'account is not active' USING ERRCODE = '42501';
  END IF;
  -- Match RLS authority: deny tokens whose tenant/role claims are stale.
  IF v_profile.tenant_id IS DISTINCT FROM public.get_tenant_id()
     OR v_profile.role IS DISTINCT FROM public.get_user_role() THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_row
  FROM public.case_entries c
  WHERE c.id = p_case_id
    AND c.tenant_id = v_profile.tenant_id
    AND c.deleted_at IS NULL
    AND (
      (v_profile.role = 'resident' AND c.resident_id = v_profile.id)
      OR v_profile.role IN ('supervisor', 'director', 'institution_admin', 'admin')
    );

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_row.is_deidentified OR (v_row.patient_mrn IS NULL AND v_row.patient_dob IS NULL) THEN
    RETURN jsonb_build_object(
      'id', v_row.id,
      'tenant_id', v_row.tenant_id,
      'resident_id', v_row.resident_id,
      'is_deidentified', v_row.is_deidentified,
      'patient_mrn', NULL,
      'patient_dob', NULL,
      'revealed', false
    );
  END IF;

  INSERT INTO public.audit_logs (
    tenant_id, user_id, action, resource_type, resource_id, changes
  ) VALUES (
    v_row.tenant_id,
    v_uid,
    'phi_view',
    'case_entry',
    v_row.id,
    jsonb_build_object('fields', jsonb_build_array('patient_mrn', 'patient_dob'))
  );

  RETURN jsonb_build_object(
    'id', v_row.id,
    'tenant_id', v_row.tenant_id,
    'resident_id', v_row.resident_id,
    'is_deidentified', v_row.is_deidentified,
    'patient_mrn', v_row.patient_mrn,
    'patient_dob', CASE WHEN v_row.patient_dob IS NULL THEN NULL ELSE to_char(v_row.patient_dob, 'YYYY-MM-DD') END,
    'revealed', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reveal_case_phi(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reveal_case_phi(uuid) TO authenticated, service_role;
