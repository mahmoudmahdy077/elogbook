-- 20261201000100_e1_approval_read_scope.sql
--
-- E1 H3 — residents must not read other residents' approval requests.
--
-- The SELECT policy was tenant-wide, so any resident could read every
-- approval request and its rejection comment in the tenant. Keep supervisor+
-- tenant inbox access; residents see only requests whose entry belongs to
-- their own profile. INSERT/UPDATE policies are unchanged.
--
-- destructive: no — one SELECT policy replaced.

DROP POLICY IF EXISTS "Tenant members read approval requests" ON public.approval_requests;
CREATE POLICY "Tenant members read approval requests" ON public.approval_requests
  FOR SELECT TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND (
      get_user_role() IN ('supervisor', 'director', 'institution_admin', 'admin')
      OR entry_id IN (
        SELECT ce.id
        FROM public.case_entries ce
        JOIN public.profiles p ON p.id = ce.resident_id
        WHERE p.user_id = auth.uid()
      )
    )
  );
