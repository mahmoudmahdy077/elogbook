import { getAuthContext } from '@/lib/supabase/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import ClientSubscriptionPlans from '@/components/ClientSubscriptionPlans';
import ManageSubscriptionButton from '@/components/ManageSubscriptionButton';
import InvoiceHistory from '@/components/InvoiceHistory';
import ErrorDisplay from '@/components/ErrorDisplay';

interface SubscriptionPlan {
  name: string;
  price_monthly: number;
}

export default async function BillingPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant: tenantSlug } = await params;
  const auth = await getAuthContext();

  if (auth.tenant.slug !== tenantSlug) redirect('/login');

  const BILLING_ROLES = ['institution_admin', 'admin'];
  if (!BILLING_ROLES.includes(auth.profile.role)) {
    redirect(`/${tenantSlug}/dashboard`);
  }

  const supabase = await createServerSupabase();

  const [plansResult, subscriptionResult, gatewayResult, purchasesResult, caseCountResult, residentCountResult, paymentsResult] = await Promise.all([
    supabase
      .from('subscription_plans')
      .select('id, name, slug, price_monthly, features, tenant_type, max_residents')
      .eq('tenant_type', auth.tenant.tenant_type)
      .order('price_monthly', { ascending: true }),
    supabase
      .from('subscriptions')
      .select('id, plan_id, tenant_id, status, current_period_end, plan:subscription_plans(name, price_monthly)')
      .eq('tenant_id', auth.profile.tenant_id)
      .eq('status', 'active')
      .maybeSingle(),
    // SELECT is revoked from `authenticated` on this table (secret storage).
    createServiceRoleClient()
      .from('payment_gateway_config')
      .select('provider, publishable_key')
      .eq('tenant_id', auth.profile.tenant_id)
      .eq('is_active', true)
      .maybeSingle(),
    supabase
      .from('one_time_purchases')
      .select('id, purchase_type, amount, created_at, status')
      .eq('resident_id', auth.profile.id)
      .eq('purchase_type', 'ai_report')
      .order('created_at', { ascending: false }),
    supabase
      .from('case_entries')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', auth.profile.tenant_id)
      .is('deleted_at', null),
    supabase
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', auth.profile.tenant_id),
    supabase
      .from('payments')
      .select('id, amount, status, created_at')
      .eq('tenant_id', auth.profile.tenant_id)
      .order('created_at', { ascending: false })
      .limit(10),
  ]);

  const error = plansResult.error || subscriptionResult.error || gatewayResult.error || purchasesResult.error || caseCountResult.error || residentCountResult.error || paymentsResult.error;
  if (error) return <ErrorDisplay message={error.message} />;

  const plans = plansResult.data;
  const subscription = subscriptionResult.data;
  const gatewayConfig = gatewayResult.data;
  const purchases = purchasesResult.data;
  const caseCount = caseCountResult.count;
  const residentCount = residentCountResult.count;
  const payments = paymentsResult.data;

  const embeddedPlan = (subscription as Record<string, unknown> | null)?.plan as SubscriptionPlan | null;
  // The embedded join can be absent (restricted relationship or a plan row
  // outside the tenant type); the already-loaded catalogue is the fallback.
  const plan = embeddedPlan
    ?? (plans ?? []).find((candidate: { id: string }) => candidate.id === subscription?.plan_id) as SubscriptionPlan | undefined
    ?? null;

  function StatusBadge({ status }: { status: string }) {
    const isSuccess = status === 'completed' || status === 'succeeded';
    return (
      <span
        className={`br-chip ${isSuccess ? 'br-chip--success' : 'br-chip--warning'}`}
      >
        {isSuccess ? 'Paid' : status}
      </span>
    );
  }

  function PurchaseBadge({ status }: { status: string }) {
    const isDelivered = status === 'completed';
    return (
      <span
        className={`br-chip ${isDelivered ? 'br-chip--success' : 'br-chip--warning'}`}
      >
        {isDelivered ? 'Delivered' : 'Pending'}
      </span>
    );
  }

  return (
    <div className="br-page">
      <div className="br-head">
        <div>
          <h1>Billing &amp; subscription</h1>
          <p>The plan, the usage it is measured by, and every payment recorded for this institution.</p>
        </div>
      </div>

      {subscription && (
        <section className="br-sheet" aria-labelledby="br-plan-title">
          <div className="br-strip">
            <div>
              <h2 id="br-plan-title" className="br-section-title">Current plan</h2>
              <p className="br-plan-name">{plan?.name ?? 'Unknown plan'}</p>
              <p className="br-plan-price">${Number(plan?.price_monthly ?? 0).toFixed(2)}/month</p>
            </div>
            <div className="br-plan-meta">
              <span className="br-chip br-chip--success">Active</span>
              {subscription.current_period_end && (
                <p className="br-next clinical-data">
                  Next billing {new Date(subscription.current_period_end).toLocaleDateString()}
                </p>
              )}
              <ManageSubscriptionButton />
            </div>
          </div>
        </section>
      )}
      {subscription && <InvoiceHistory tenantSlug={tenantSlug} />}

      <section className="br-sheet" aria-labelledby="br-usage-title">
        <h2 id="br-usage-title" className="br-section-title">Usage this period</h2>
        <div className="br-figures br-figures--two">
          <div className="br-figure">
            <p className="br-figure__value">{caseCount ?? 0}</p>
            <p className="br-figure__label">Cases logged</p>
          </div>
          <div className="br-figure">
            <p className="br-figure__value">{residentCount ?? 0}</p>
            <p className="br-figure__label">Team members</p>
          </div>
        </div>
      </section>

      <section className="br-sheet" aria-labelledby="br-payments-title">
        <h2 id="br-payments-title" className="br-section-title">Payment history</h2>
        {!payments || payments.length === 0 ? (
          <p className="br-empty">No payments recorded yet.</p>
        ) : (
          <div className="br-ledger">
            {payments.map((p: { id: string; amount: number; status: string; created_at: string }) => (
              <div key={p.id} className="br-row">
                <div className="br-row__main">
                  <p className="br-row__title">${Number(p.amount).toFixed(2)}</p>
                  <p className="br-row__meta clinical-data">{new Date(p.created_at).toLocaleDateString()}</p>
                </div>
                <StatusBadge status={p.status} />
              </div>
            ))}
          </div>
        )}
      </section>

      <ClientSubscriptionPlans
        plans={plans ?? []}
        tenantId={auth.profile.tenant_id}
        gatewayProvider={gatewayConfig?.provider ?? null}
        publishableKey={gatewayConfig?.publishable_key ?? null}
        currentPlanId={subscription?.plan_id ?? null}
      />

      <section className="br-sheet" aria-labelledby="br-ai-title">
        <h2 id="br-ai-title" className="br-section-title">AI report credits</h2>
        <p className="br-note">
          Generate comprehensive AI analysis reports for your cases. One-time purchase of $4.99 per report.
        </p>
        {(!purchases || purchases.length === 0) ? (
          <p className="br-empty">No AI report purchases yet.</p>
        ) : (
          <div className="br-ledger">
            {purchases.map((p: { id: string; purchase_type: string; amount: number; created_at: string; status: string }) => (
              <div key={p.id} className="br-row">
                <div className="br-row__main">
                  <p className="br-row__title">${Number(p.amount).toFixed(2)}</p>
                  <p className="br-row__meta clinical-data">{new Date(p.created_at).toLocaleDateString()}</p>
                </div>
                <PurchaseBadge status={p.status} />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
