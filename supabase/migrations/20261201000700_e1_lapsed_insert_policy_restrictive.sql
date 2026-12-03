-- 20261201000700_e1_lapsed_insert_policy_restrictive.sql
--
-- E1 Loop 8 adversarial finding (critical, pre-existing):
-- "no_inserts_for_lapsed_tenants" (00010, rewritten in 00012) was created as a
-- PERMISSIVE policy whose WITH CHECK returns true for supervisor+ so a lapsed
-- institution does not block them. Postgres ORs permissive policies, so that
-- branch became an allow-list: a supervisor could INSERT a case for another
-- resident, or into another tenant entirely, because the only other INSERT
-- policy ("Authenticated users can insert own entries") was no longer required.
--
-- Fix: keep the same predicate but make the policy RESTRICTIVE, so it ANDs
-- with the own-entry policy instead of replacing it. Supervisors still skip
-- the lapsed-subscription block, but must still insert their own row in their
-- own tenant. Negative tests: p2_33 (other resident, cross-tenant).
--
-- destructive: no — one INSERT policy dropped and recreated as restrictive.

DROP POLICY IF EXISTS no_inserts_for_lapsed_tenants ON public.case_entries;
CREATE POLICY no_inserts_for_lapsed_tenants ON public.case_entries
  AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (
    CASE
      WHEN get_user_role() IN ('supervisor', 'director', 'institution_admin', 'admin') THEN true
      ELSE NOT EXISTS (
        SELECT 1
        FROM public.subscriptions
        WHERE subscriptions.tenant_id = case_entries.tenant_id
          AND subscriptions.status IN ('past_due', 'unpaid')
      )
    END
  );

COMMENT ON POLICY no_inserts_for_lapsed_tenants ON public.case_entries IS
  'E1 Loop 8: RESTRICTIVE. Blocks lapsed institution inserts; the supervisor+ branch only lifts this guard, it no longer grants the insert (that still needs the own-entry permissive policy).';
