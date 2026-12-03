-- ============================================================================
-- Loop 21: remove the blanket anon privileges and the anon default ACLs.
--
-- 20261028000000 restored the deployed grant matrix with
-- `GRANT ALL ON ALL TABLES ... TO anon` and matching ALTER DEFAULT
-- PRIVILEGES, so anon (the signed-out key) holds full DML on every public
-- table and every table created later. RLS is the only gate; one missing or
-- PUBLIC policy then exposes or accepts data for an unauthenticated caller
-- (custom_plan_features was readable this way).
--
-- The product only needs anon to read the public plan catalogue (the
-- signed-out pricing/landing pages fall back if it is empty). Everything
-- else is authenticated or service_role.
-- ============================================================================

-- 1. Remove anon's table and sequence privileges, including future objects.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon;

-- 2. No public table is readable by anon: the signed-out pricing and landing
--    pages already fall back to the shared constants (their policy is
--    authenticated-only), and the public site pages load through the service
--    role.

-- 3. custom_plan_features was readable by PUBLIC (policy without TO) under
--    the blanket grant. Keep it authenticated-only.
DROP POLICY IF EXISTS "All authenticated can read custom plan features" ON public.custom_plan_features;
CREATE POLICY "Authenticated can read custom plan features"
  ON public.custom_plan_features
  FOR SELECT TO authenticated
  USING (true);

-- 4. The legacy invite stub is a SECURITY DEFINER function with default
--    PUBLIC EXECUTE. It does nothing today; keep it off the anon surface so a
--    future implementation cannot become anonymously callable.
REVOKE ALL ON FUNCTION public.invite_user(TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_user(TEXT, UUID, TEXT, TEXT) TO authenticated, service_role;

-- 5. tenant_identifiable_allowed is a policy helper called from definer
--    triggers/RPCs, not by clients; it disclosed a tenant's data-mode policy
--    for any tenant id when called anonymously.
REVOKE ALL ON FUNCTION public.tenant_identifiable_allowed(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tenant_identifiable_allowed(UUID) TO authenticated, service_role;
