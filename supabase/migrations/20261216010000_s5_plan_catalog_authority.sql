-- S5-L5: move the global subscription plan catalog behind platform-operator authority.
--
-- The plan catalog is installation-global (not tenant-scoped), yet the old
-- policies let any profile with role `admin` (a tenant-level role) INSERT,
-- UPDATE or DELETE `subscription_plans` and `custom_plan_features` through
-- PostgREST. Authority for host-wide data comes only from an active row in
-- `platform_admins` (T17). This migration replaces both write policies with
-- an active-platform-operator check through a SECURITY DEFINER helper, so the
-- registry remains unreadable to ordinary authenticated callers.
--
-- destructive: no — policies are dropped and recreated; no rows or tables are
-- removed. Reversible by restoring the prior policies.

CREATE OR REPLACE FUNCTION public.is_active_platform_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = auth.uid()
      AND pa.status = 'active'
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_platform_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_active_platform_admin() FROM anon;
GRANT EXECUTE ON FUNCTION public.is_active_platform_admin() TO authenticated, service_role;

DROP POLICY IF EXISTS "Admin can manage subscription plans" ON public.subscription_plans;
CREATE POLICY "Platform operators manage subscription plans" ON public.subscription_plans
  FOR ALL TO authenticated
  USING (public.is_active_platform_admin())
  WITH CHECK (public.is_active_platform_admin());

DROP POLICY IF EXISTS "Admin can manage custom plan features" ON public.custom_plan_features;
CREATE POLICY "Platform operators manage custom plan features" ON public.custom_plan_features
  FOR ALL TO authenticated
  USING (public.is_active_platform_admin())
  WITH CHECK (public.is_active_platform_admin());
