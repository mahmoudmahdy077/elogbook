-- 20261201000800_e1_lapsed_policy_latest_status.sql
--
-- E1 Loop 8 defect: the RESTRICTIVE lapsed policy added in 20261201000700 used
-- NOT EXISTS over every subscriptions row with past_due/unpaid, while
-- block_lapsed_tenant_submit (00055) reads the LATEST row
-- (ORDER BY created_at DESC LIMIT 1). Billing history keeps an old unpaid or
-- canceled row next to a current active one, so the policy locked a paying
-- tenant out of case logging: observed in p2_35 as
--   new row violates row-level security policy "no_inserts_for_lapsed_tenants".
--
-- The policy now matches the trigger: institution tenants only, latest row
-- only, and the same lapsed statuses (past_due, unpaid, canceled). A tenant
-- with no subscription row is treated as active, as in the trigger.
--
-- destructive: no — one restrictive INSERT policy replaced.

DROP POLICY IF EXISTS no_inserts_for_lapsed_tenants ON public.case_entries;
CREATE POLICY no_inserts_for_lapsed_tenants ON public.case_entries
  AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (
    CASE
      WHEN get_user_role() IN ('supervisor', 'director', 'institution_admin', 'admin') THEN true
      ELSE NOT (
        EXISTS (
          SELECT 1 FROM public.tenants t
           WHERE t.id = case_entries.tenant_id
             AND t.tenant_type = 'institution'
        )
        AND COALESCE(
          (
            SELECT s.status
              FROM public.subscriptions s
             WHERE s.tenant_id = case_entries.tenant_id
             ORDER BY s.created_at DESC
             LIMIT 1
          ),
          'active'
        ) IN ('past_due', 'unpaid', 'canceled')
      )
    END
  );

COMMENT ON POLICY no_inserts_for_lapsed_tenants ON public.case_entries IS
  'E1 Loop 8: RESTRICTIVE. Blocks institution inserts only when the LATEST subscription row is past_due/unpaid/canceled, matching block_lapsed_tenant_submit. The supervisor+ branch only lifts this guard; the own-entry permissive policy still applies.';
