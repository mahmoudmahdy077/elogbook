import Link from 'next/link';
import { loadPricingPlans, type PricingPlan } from '@/lib/pricing/plans';

// Static/ISR public page: the plan catalogue is fetched at build/revalidation
// time through a cached public REST read instead of querying per request.
// Next requires a literal segment config; keep in sync with PRICING_REVALIDATE_SECONDS.
export const revalidate = 300;

const FEATURE_LABELS: Record<string, string> = {
  max_cases: 'cases logged',
  ai: 'AI insights',
  pdf_export: 'PDF export',
  approval_workflow: 'Supervisor approval',
  goal_tracking: 'Goal tracking',
  audit_trail: 'Immutable audit trail',
  sso: 'SSO',
  scim: 'SCIM provisioning',
};

function featureLine([key, value]: [string, unknown]): string | null {
  if (value === false || value === null || value === undefined) return null;
  if (key === 'max_cases') return `Up to ${String(value)} cases`;
  if (key === 'max_residents') return null;
  const label = FEATURE_LABELS[key] ?? key.replace(/_/g, ' ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function priceLabel(plan: PricingPlan): string {
  if (plan.price_monthly > 0) return `$${plan.price_monthly.toFixed(2)}`;
  if (plan.slug === 'free') return '$0';
  return 'Custom';
}

export default async function PricingPage() {
  const { plans, live } = await loadPricingPlans();

  return (
    <div className="min-h-screen bg-backdrop text-text-primary">
      <main id="main-content" className="max-w-5xl mx-auto px-4 py-16">
        <h1 className="text-4xl font-heading font-bold text-center mb-2">Pricing</h1>
        <p className="text-center text-text-secondary mb-12">
          Pick the plan that fits your training. Cancel anytime.
        </p>
        {!live ? (
          <p className="mb-8 text-center text-xs text-text-muted" data-testid="pricing-fallback-note">
            Prices below are the standard list prices. Sign in to see your current plan.
          </p>
        ) : null}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => {
            const features = Object.entries(plan.features ?? {})
              .map(featureLine)
              .filter((line): line is string => Boolean(line));
            // Institution plans are provisioned by sales today — self-serve
            // signup always creates an individual tenant, so a "Sign up"
            // button here would silently give the buyer the wrong account type.
            const isInstitution = plan.tenant_type === 'institution';
            return (
              <div key={plan.id} data-testid="plan-card" className="panel flex flex-col p-6">
                <p className="mb-1 font-mono text-[11px] uppercase tracking-wide text-text-muted">
                  {plan.tenant_type === 'individual' ? 'Individual' : 'Institution'}
                </p>
                <h2 className="mb-1 font-heading text-xl font-semibold">{plan.name}</h2>
                <p className="mb-4 text-3xl font-bold">
                  {priceLabel(plan)}
                  {plan.price_monthly > 0 ? (
                    <span className="text-sm font-normal text-text-muted">/mo</span>
                  ) : null}
                </p>
                <ul className="mb-6 flex-1 space-y-1 text-sm text-text-secondary">
                  {plan.max_residents ? <li>Up to {plan.max_residents} residents</li> : null}
                  {features.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                {isInstitution ? (
                  <Link
                    href="/contact"
                    className="flex min-h-[44px] items-center justify-center rounded-lg border border-border-active py-2 text-center text-sm font-medium text-text-secondary hover:border-primary-glow"
                  >
                    Contact sales
                  </Link>
                ) : (
                  <Link
                    href={plan.slug === 'free' ? '/signup' : `/signup?plan=${plan.slug}`}
                    className="flex min-h-[44px] items-center justify-center rounded-lg bg-primary py-2 text-center text-sm font-medium text-white"
                  >
                    {plan.slug === 'free' ? 'Sign up free' : 'Sign up'}
                  </Link>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-12 text-center text-sm text-text-muted">
          Need SSO, SCIM, or a BAA?{' '}
          <Link href="/contact" className="inline-flex min-h-[44px] items-center text-fg-primary underline">
            Contact us
          </Link>
          .
        </p>
      </main>
    </div>
  );
}
