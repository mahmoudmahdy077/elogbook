import Link from 'next/link';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import PlatformPlansPanel, { type PlatformPlan } from '../PlatformPlansPanel';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** Platform subscription-plan catalogue editor (S5-L11). */
export default async function PlatformPlansPage() {
  let plans: PlatformPlan[] = [];
  let error: string | null = null;
  try {
    const adminClient = createServiceRoleClient();
    const { data: planRows, error: plansError } = await adminClient
      .from('subscription_plans') // tenant-scope-exempt: installation-global plan catalogue (platform operator page)
      .select('*')
      .order('price_monthly', { ascending: true });
    if (plansError) {
      error = 'Could not load subscription plans.';
    } else {
      const planIds = (planRows ?? []).map((p) => p.id);
      const { data: features } = planIds.length
        ? await adminClient.from('custom_plan_features').select('*').in('plan_id', planIds)
        : { data: [] };
      const byPlan = new Map<string, PlatformPlan['custom_features']>();
      for (const feature of features ?? []) {
        const list = byPlan.get(feature.plan_id) ?? [];
        list.push({ feature_key: feature.feature_key, feature_value: feature.feature_value });
        byPlan.set(feature.plan_id, list);
      }
      plans = ((planRows ?? []) as Omit<PlatformPlan, 'custom_features'>[]).map((plan) => ({
        ...plan,
        features: (plan.features ?? {}) as Record<string, unknown>,
        custom_features: byPlan.get(plan.id) ?? [],
      }));
    }
  } catch {
    error = 'Could not load subscription plans.';
  }

  return (
    <div className="pf-page">
      <div className="pf-head">
        <div>
          <h1>Plans</h1>
          <p>
            Installation-wide subscription catalogue. Changes affect every tenant&apos;s plan
            options and are limited to platform operators.
          </p>
        </div>
        <div className="pf-head__meta">
          <Link className="pf-inline-link" href="/platform">
            ← Back to Platform
          </Link>
        </div>
      </div>
      <PlatformPlansPanel initialPlans={plans} initialError={error} />
    </div>
  );
}
