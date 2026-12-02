-- ============================================================================
-- SKILLS25 loop 3 — write scope for training records, shared reflections and
-- the duty-hours RPC.
--
-- Finding (s3_01): the 2026-11-26 hardening migration dropped each table's
-- blanket tenant policy and kept the older role-only write policies. RLS
-- permissive policies are OR'd, so a director of tenant A could INSERT,
-- UPDATE or DELETE tenant B's rotations and scholarly activities, and read,
-- update or delete shared reflections in every tenant. The duty-hours RPC was
-- the one p_tenant_id function with no membership check.
--
-- Fix: every policy that grants a write carries the tenant predicate in USING
-- and WITH CHECK, the reflections policies carry it on all four verbs, and the
-- RPC raises 42501 for a foreign tenant.
--
-- Down: re-create rotations_insert_director / rotations_update_director /
-- rotations_delete_director as in 00079_rotations.sql, the scholarly policies
-- as in 00091_scholarly_activity.sql, the reflections policies as in
-- 20261022000000_reflections.sql, and get_duty_4wk_violations as in
-- 20260826170000_duty_4wk_rolling.sql. Down restores the cross-tenant hole;
-- only use it to roll the whole branch back.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. rotations — director+ writes stay inside their tenant
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS rotations_insert_director ON public.rotations;
CREATE POLICY rotations_insert_director ON public.rotations
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = get_tenant_id()
    AND get_user_role() IN ('director', 'institution_admin', 'admin')
  );

DROP POLICY IF EXISTS rotations_update_director ON public.rotations;
CREATE POLICY rotations_update_director ON public.rotations
  FOR UPDATE TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND get_user_role() IN ('director', 'institution_admin', 'admin')
  )
  WITH CHECK (
    tenant_id = get_tenant_id()
    AND get_user_role() IN ('director', 'institution_admin', 'admin')
  );

DROP POLICY IF EXISTS rotations_delete_director ON public.rotations;
CREATE POLICY rotations_delete_director ON public.rotations
  FOR DELETE TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND get_user_role() IN ('director', 'institution_admin', 'admin')
  );

-- ---------------------------------------------------------------------------
-- 2. scholarly_activities — own insert, director+ update/delete, same tenant
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS scholarly_insert_own ON public.scholarly_activities;
CREATE POLICY scholarly_insert_own ON public.scholarly_activities
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = get_tenant_id()
    AND resident_id = (SELECT id FROM public.profiles WHERE user_id = auth.uid())
    AND get_user_role() IN ('supervisor', 'director', 'institution_admin', 'admin', 'resident')
  );

DROP POLICY IF EXISTS scholarly_update_director ON public.scholarly_activities;
CREATE POLICY scholarly_update_director ON public.scholarly_activities
  FOR UPDATE TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND get_user_role() IN ('director', 'institution_admin', 'admin')
  )
  WITH CHECK (
    tenant_id = get_tenant_id()
    AND get_user_role() IN ('director', 'institution_admin', 'admin')
  );

DROP POLICY IF EXISTS scholarly_delete_director ON public.scholarly_activities;
CREATE POLICY scholarly_delete_director ON public.scholarly_activities
  FOR DELETE TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND get_user_role() IN ('director', 'institution_admin', 'admin')
  );

-- ---------------------------------------------------------------------------
-- 3. reflections — author, or a director+ inside the same tenant once shared
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS reflections_insert_own ON public.reflections;
CREATE POLICY reflections_insert_own ON public.reflections
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = get_tenant_id()
    AND author_id = (SELECT id FROM public.profiles WHERE user_id = auth.uid())
    AND get_user_role() IN ('resident', 'supervisor', 'director', 'institution_admin', 'admin')
  );

DROP POLICY IF EXISTS reflections_select ON public.reflections;
CREATE POLICY reflections_select ON public.reflections
  FOR SELECT TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND (
      author_id = (SELECT id FROM public.profiles WHERE user_id = auth.uid())
      OR (shared AND get_user_role() IN ('director', 'institution_admin', 'admin'))
    )
  );

DROP POLICY IF EXISTS reflections_update ON public.reflections;
CREATE POLICY reflections_update ON public.reflections
  FOR UPDATE TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND (
      author_id = (SELECT id FROM public.profiles WHERE user_id = auth.uid())
      OR (shared AND get_user_role() IN ('director', 'institution_admin', 'admin'))
    )
  )
  WITH CHECK (
    tenant_id = get_tenant_id()
    AND (
      author_id = (SELECT id FROM public.profiles WHERE user_id = auth.uid())
      OR (shared AND get_user_role() IN ('director', 'institution_admin', 'admin'))
    )
  );

DROP POLICY IF EXISTS reflections_delete ON public.reflections;
CREATE POLICY reflections_delete ON public.reflections
  FOR DELETE TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND (
      author_id = (SELECT id FROM public.profiles WHERE user_id = auth.uid())
      OR (shared AND get_user_role() IN ('director', 'institution_admin', 'admin'))
    )
  );

-- ---------------------------------------------------------------------------
-- 4. get_duty_4wk_violations — the argument must be the caller's tenant
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_duty_4wk_violations(p_tenant_id UUID)
RETURNS TABLE (
  tenant_id UUID,
  resident_id UUID,
  window_start DATE,
  window_end DATE,
  avg_hours NUMERIC,
  weeks_in_window BIGINT,
  week_hours NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.role() IS NOT NULL
     AND auth.role() IS DISTINCT FROM 'service_role'
     AND p_tenant_id IS NOT NULL
     AND p_tenant_id IS DISTINCT FROM public.get_tenant_id() THEN
    RAISE EXCEPTION 'cross-tenant duty access denied' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT v.tenant_id, v.resident_id, v.window_start, v.window_end,
         v.avg_hours, v.weeks_in_window::BIGINT, v.week_hours
  FROM public.duty_4wk_violations v
  WHERE v.tenant_id = CASE
      WHEN auth.role() = 'service_role' THEN COALESCE(p_tenant_id, v.tenant_id)
      ELSE public.get_tenant_id()
    END
    AND (p_tenant_id IS NULL OR v.tenant_id = p_tenant_id)
  ORDER BY v.resident_id, v.window_end;
END;
$$;

COMMENT ON FUNCTION public.get_duty_4wk_violations(UUID) IS
  'ACGME 4-week rolling duty-hour violations for the caller tenant. A foreign p_tenant_id raises 42501; service_role may read any tenant or all rows (SKILLS25 loop 3).';
