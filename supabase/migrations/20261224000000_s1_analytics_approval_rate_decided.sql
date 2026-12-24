-- S1-L31: Analytics approval-rate trend must ignore months without decisions.
--
-- get_analytics_data() emitted rate = 0 for every month with no approved or
-- rejected cases, so the /analytics sparkline averaged ten empty months into
-- the headline rate (showing 25% when only three months had decisions). Return
-- SQL/JSON null when approved + rejected = 0; a month where every decision
-- was a rejection still returns a real 0. Every other field is unchanged from
-- 20261223000100_fix_analytics_and_report_scoping.sql.
--
-- destructive: no — replaces one function, no rows touched.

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
           CASE
             WHEN COALESCE(a.approved, 0) + COALESCE(a.rejected, 0) = 0 THEN NULL
             ELSE round(a.approved::numeric / (a.approved + a.rejected), 3)
           END AS rate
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

REVOKE EXECUTE ON FUNCTION public.get_analytics_data(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_analytics_data(UUID) TO authenticated, service_role;
