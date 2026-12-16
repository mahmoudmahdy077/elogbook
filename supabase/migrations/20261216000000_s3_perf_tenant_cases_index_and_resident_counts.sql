-- ============================================================================
-- S3 loop 2 — tenant-wide cases listing index + dashboard resident_counts fix
--
-- 1. The cases page default query lists a tenant's cases newest first
--    (ORDER BY created_at DESC LIMIT 20) with no resident or status filter for
--    supervisor+. Existing indexes lead with resident_id or status, so the
--    tenant-wide listing sorts/reads more rows than needed. Add the partial
--    (tenant_id, created_at DESC) WHERE deleted_at IS NULL index.
--
-- 2. 20261028010000 and 20261126000300 replaced get_dashboard_data without the
--    resident_counts aggregate that the dashboard page and its RPC boundary
--    still read, so director+ resident case counts silently showed 0. Restore
--    the aggregate while keeping the latest JWT-derived role/tenant guard.
--    resident_counts is scoped to director+ (empty array for other roles).
--
-- rollback: DROP INDEX IF EXISTS public.idx_case_entries_tenant_created;
--           re-apply the get_dashboard_data body from 20261126000300.
-- destructive: no — adds one index and replaces one function body.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_case_entries_tenant_created
  ON public.case_entries (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.get_dashboard_data(
  p_tenant_id uuid,
  p_resident_id uuid,
  p_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_stats           JSONB;
  v_recent_cases    JSONB;
  v_resident_counts JSONB;
  v_pending_approvals BIGINT;
  v_total_residents BIGINT;
  v_role            TEXT;
  v_resident        UUID;
BEGIN
  IF auth.role() IS NOT NULL AND auth.role() IS DISTINCT FROM 'service_role' THEN
    IF p_tenant_id IS DISTINCT FROM get_tenant_id() THEN
      RAISE EXCEPTION 'cross-tenant dashboard access denied' USING ERRCODE = '42501';
    END IF;
    -- Never trust the caller's claimed role or resident id.
    v_role := get_user_role();
    SELECT id INTO v_resident FROM public.profiles WHERE user_id = auth.uid();
  ELSE
    v_role := COALESCE(p_role, 'resident');
    v_resident := p_resident_id;
  END IF;

  SELECT jsonb_build_object(
    'draft',    COALESCE(count(*) FILTER (WHERE status = 'draft'),    0),
    'pending',  COALESCE(count(*) FILTER (WHERE status = 'pending'),  0),
    'approved', COALESCE(count(*) FILTER (WHERE status = 'approved'), 0),
    'rejected', COALESCE(count(*) FILTER (WHERE status = 'rejected'), 0)
  ) INTO v_stats
  FROM public.case_entries
  WHERE tenant_id = p_tenant_id
    AND deleted_at IS NULL
    AND (v_role <> 'resident' OR resident_id = v_resident);

  SELECT jsonb_agg(sub ORDER BY sub.created_at DESC)
  INTO v_recent_cases
  FROM (
    SELECT
      ce.id,
      ce.case_date,
      ce.status,
      ct.name     AS template_name,
      ct.specialty AS template_specialty,
      ce.created_at
    FROM public.case_entries ce
    JOIN public.case_templates ct ON ct.id = ce.template_id
    WHERE ce.tenant_id = p_tenant_id
      AND ce.deleted_at IS NULL
      AND (v_role <> 'resident' OR ce.resident_id = v_resident)
    ORDER BY ce.created_at DESC
    LIMIT 5
  ) sub;

  IF v_recent_cases IS NULL THEN
    v_recent_cases := '[]'::jsonb;
  END IF;

  -- Per-resident totals for the director+ dashboard resident table. Kept
  -- empty for residents and supervisors so no role receives aggregate counts
  -- it does not render.
  IF v_role IN ('director', 'institution_admin', 'admin') THEN
    SELECT COALESCE(jsonb_agg(t ORDER BY t.resident_id), '[]'::jsonb)
    INTO v_resident_counts
    FROM (
      SELECT ce.resident_id,
             count(*) AS total,
             count(*) FILTER (WHERE ce.status = 'approved') AS approved
      FROM public.case_entries ce
      WHERE ce.tenant_id = p_tenant_id
        AND ce.deleted_at IS NULL
      GROUP BY ce.resident_id
    ) t;
  ELSE
    v_resident_counts := '[]'::jsonb;
  END IF;

  SELECT COUNT(*) INTO v_pending_approvals
  FROM public.case_entries
  WHERE tenant_id = p_tenant_id
    AND status = 'pending'
    AND deleted_at IS NULL;

  SELECT COUNT(*) INTO v_total_residents
  FROM public.profiles
  WHERE tenant_id = p_tenant_id
    AND role = 'resident';

  RETURN jsonb_build_object(
    'stats',              v_stats,
    'recent_cases',       v_recent_cases,
    'resident_counts',    v_resident_counts,
    'pending_approvals',  v_pending_approvals,
    'total_residents',    v_total_residents
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_dashboard_data(UUID, UUID, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_data(UUID, UUID, TEXT)
  TO authenticated, service_role;
