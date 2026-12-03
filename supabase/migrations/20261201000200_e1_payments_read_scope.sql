-- 20261201000200_e1_payments_read_scope.sql
--
-- E1 H4 — payment amounts/history are tenant-wide readable today, so any
-- resident can read the institution's payment history. Restrict payments
-- SELECT to institution_admin/admin. The existing ALL policy already limits
-- management to those roles.
--
-- subscriptions deliberately stays tenant-readable: resident pages select only
-- status/plan for quota and subscription UI, and no resident code selects
-- gateway/customer fields. Narrowing it would break that UI without reducing
-- the payment-history exposure.
--
-- destructive: no — one SELECT policy replaced.

DROP POLICY IF EXISTS "Tenant members can read own payment history" ON public.payments;
CREATE POLICY "Admins read tenant payment history" ON public.payments
  FOR SELECT TO authenticated
  USING (
    tenant_id = get_tenant_id()
    AND get_user_role() IN ('institution_admin', 'admin')
  );
