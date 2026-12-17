import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';

export { POST, PUT, DELETE } from '@/lib/platform/plan-catalog-handlers';

export async function GET(_request: NextRequest) {
  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  const { data: plans, error } = await supabase
    .from('subscription_plans')
    .select('*')
    .order('price_monthly', { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const planIds = (plans ?? []).map((p) => p.id);
  const { data: features } = planIds.length
    ? await supabase.from('custom_plan_features').select('*').in('plan_id', planIds)
    : { data: [] };

  const byPlan = new Map<string, unknown[]>();
  for (const feature of features ?? []) {
    const list = byPlan.get(feature.plan_id) ?? [];
    list.push(feature);
    byPlan.set(feature.plan_id, list);
  }

  return NextResponse.json({
    plans: (plans ?? []).map((plan) => ({
      ...plan,
      custom_features: byPlan.get(plan.id) ?? [],
    })),
  });
}
