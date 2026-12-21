-- 20261221001100_fix_analytics_and_report_scoping.sql
--
-- Two reporting defects found in the production audit:
--
-- 1. get_analytics_data() generated its 12-month series from the 21st of the
--    month (CURRENT_DATE - 11 months) but joined against date_trunc('month',
--    case_date), so every monthly volume bucket missed and the dashboard
--    always showed 0 cases. Truncate the series to the first of the month.
-- 2. get_report_counts() checked only tenant membership, so residents saw
--    institution-wide case counts and faculty evaluation averages. Scope the
--    counts to the caller's own resident_id when the caller is a resident;
--    supervisors/directors/admins keep tenant-wide reports.
--
-- destructive: no — replaces two functions, no rows touched.

CREATE OR REPLACE FUNCTION public.get_analytics_data(p_tenant_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_from DATE := (CURRENT_DATE - INTERVAL '11 months')::DATE;
  v_monthly_volume JSONB;
  v_specialty JSONB;
  v_monthly_rate JSONB;
  v_workload JSONB;
BEGIN
  IF auth.role() IS NOT NULL AND auth.role() IS DISTINCT FROM 'service_role' THEN
    IF p_tenant_id IS DISTINCT FROM get_tenant_id() THEN
      RAISE EXCEPTION 'cross-tenant analytics access denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(t ORDER BY t.month), '[]'::jsonb) INTO v_monthly_volume
  FROM (
    SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(c.cnt, 0) AS count
    FROM generate_series(
      date_trunc('month', v_from::timestamp),
      date_trunc('month', CURRENT_DATE::timestamp),
      '1 month'::interval
    ) AS m
    LEFT JOIN (
      SELECT date_trunc('month', case_date)::DATE AS month, count(*) AS cnt
      FROM public.case_entries
      WHERE tenant_id = p_tenant_id AND deleted_at IS NULL
      GROUP BY 1
    ) c ON c.month = m::DATE
  ) t;

  SELECT COALESCE(jsonb_agg(t ORDER BY t.count DESC), '[]'::jsonb) INTO v_specialty
  FROM (
    SELECT ct.specialty, count(*) AS count
    FROM public.case_entries ce
    JOIN public.case_templates ct ON ct.id = ce.template_id
    WHERE ce.tenant_id = p_tenant_id AND ce.deleted_at IS NULL
    GROUP BY ct.specialty
  ) t;

  SELECT COALESCE(jsonb_agg(t ORDER BY t.month), '[]'::jsonb) INTO v_monthly_rate
  FROM (
    SELECT m.month,
           COALESCE(round((a.approved::numeric / NULLIF(a.approved + a.rejected, 0)), 3), 0) AS rate
    FROM (
      SELECT to_char(m, 'YYYY-MM') AS month
      FROM generate_series(
        date_trunc('month', v_from::timestamp),
        date_trunc('month', CURRENT_DATE::timestamp),
        '1 month'::interval
      ) AS m
    ) m
    LEFT JOIN (
      SELECT to_char(date_trunc('month', case_date)::DATE, 'YYYY-MM') AS month,
             count(*) FILTER (WHERE status = 'approved') AS approved,
             count(*) FILTER (WHERE status = 'rejected') AS rejected
      FROM public.case_entries
      WHERE tenant_id = p_tenant_id AND deleted_at IS NULL
      GROUP BY 1
    ) a ON a.month = m.month
  ) t;

  SELECT COALESCE(jsonb_agg(t ORDER BY t.pending DESC), '[]'::jsonb) INTO v_workload
  FROM (
    SELECT ar.supervisor_id,
           count(*) FILTER (WHERE ar.status = 'pending')  AS pending,
           count(*) FILTER (WHERE ar.status = 'approved') AS approved,
           count(*) FILTER (WHERE ar.status = 'rejected') AS rejected,
           COALESCE(p.full_name, 'Unknown') AS supervisor_name
    FROM public.approval_requests ar
    LEFT JOIN public.profiles p ON p.id = ar.supervisor_id
    WHERE ar.tenant_id = p_tenant_id AND ar.supervisor_id IS NOT NULL
    GROUP BY ar.supervisor_id, p.full_name
  ) t;

  RETURN jsonb_build_object(
    'monthly_volume', v_monthly_volume,
    'specialty_breakdown', v_specialty,
    'monthly_approval_rate', v_monthly_rate,
    'supervisor_workload', v_workload
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_report_counts(
  p_tenant_id UUID,
  p_date_from TEXT DEFAULT NULL,
  p_date_to TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_status JSONB;
  v_specialty JSONB;
  v_eval JSONB;
  v_eval_count BIGINT;
  v_from TIMESTAMPTZ := NULLIF(p_date_from, '')::timestamptz;
  v_to TIMESTAMPTZ := NULLIF(p_date_to, '')::timestamptz;
  v_resident_id UUID := NULL;
BEGIN
  IF auth.role() IS NOT NULL AND auth.role() IS DISTINCT FROM 'service_role' THEN
    IF p_tenant_id IS DISTINCT FROM get_tenant_id() THEN
      RAISE EXCEPTION 'cross-tenant report access denied' USING ERRCODE = '42501';
    END IF;

    -- Residents only see their own figures in Reports.
    SELECT id INTO v_resident_id
    FROM public.profiles
    WHERE user_id = auth.uid()
      AND tenant_id = p_tenant_id
      AND role = 'resident'
      AND deleted_at IS NULL
    LIMIT 1;
  END IF;

  SELECT jsonb_build_object(
    'draft',    COALESCE(count(*) FILTER (WHERE status = 'draft'),    0),
    'pending',  COALESCE(count(*) FILTER (WHERE status = 'pending'),  0),
    'approved', COALESCE(count(*) FILTER (WHERE status = 'approved'), 0),
    'rejected', COALESCE(count(*) FILTER (WHERE status = 'rejected'), 0)
  ) INTO v_status
  FROM public.case_entries
  WHERE tenant_id = p_tenant_id
    AND deleted_at IS NULL
    AND (v_resident_id IS NULL OR resident_id = v_resident_id)
    AND (v_from IS NULL OR created_at >= v_from)
    AND (v_to IS NULL OR created_at <= v_to);

  SELECT COALESCE(jsonb_object_agg(specialty, count), '{}'::jsonb) INTO v_specialty
  FROM (
    SELECT ct.specialty, count(*) AS count
    FROM public.case_entries ce
    JOIN public.case_templates ct ON ct.id = ce.template_id
    WHERE ce.tenant_id = p_tenant_id
      AND ce.deleted_at IS NULL
      AND (v_resident_id IS NULL OR ce.resident_id = v_resident_id)
      AND (v_from IS NULL OR ce.created_at >= v_from)
      AND (v_to IS NULL OR ce.created_at <= v_to)
    GROUP BY ct.specialty
  ) t;

  SELECT jsonb_build_object(
    'clinical', COALESCE(round(avg(clinical_skills)::numeric, 1), 0),
    'prof',     COALESCE(round(avg(professionalism)::numeric, 1), 0),
    'proc',     COALESCE(round(avg(procedures)::numeric, 1), 0)
  ), count(*)
  INTO v_eval, v_eval_count
  FROM public.faculty_evaluations
  WHERE tenant_id = p_tenant_id
    AND (v_resident_id IS NULL OR resident_id = v_resident_id);

  RETURN jsonb_build_object(
    'status_counts', v_status,
    'specialty_counts', v_specialty,
    'eval_averages', v_eval,
    'eval_count', v_eval_count
  );
END;
$$;
