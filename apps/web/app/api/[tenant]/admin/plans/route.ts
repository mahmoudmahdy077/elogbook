import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { enforceSessionEpoch } from '@/lib/supabase/session-guard';

const ADMIN_ROLES = ['institution_admin', 'admin'];

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const { tenant: tenantSlug } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const epochError = await enforceSessionEpoch(supabase, user);
  if (epochError) return epochError;

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, tenant_id, role, tenants!inner(slug)')
    .eq('user_id', user.id)
    .single();

  if (!profile || (profile.tenants as unknown as { slug: string }).slug !== tenantSlug) {
    return NextResponse.json({ error: 'Invalid tenant' }, { status: 403 });
  }

  if (!ADMIN_ROLES.includes(profile.role)) {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
  }

  // Get all plans with features
  const { data: plans, error } = await supabase
    .from('subscription_plans')
    .select('*')
    .order('price_monthly', { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  // Get custom features for each plan
  const planIds = (plans ?? []).map(p => p.id);
  const { data: features } = await supabase
    .from('custom_plan_features')
    .select('*')
    .in('plan_id', planIds);

  // Group features by plan
  const featuresByPlan = new Map<string, unknown[]>();
  for (const f of features ?? []) {
    const existing = featuresByPlan.get(f.plan_id) || [];
    existing.push(f);
    featuresByPlan.set(f.plan_id, existing);
  }

  const enrichedPlans = (plans ?? []).map(p => ({
    ...p,
    custom_features: featuresByPlan.get(p.id) || [],
  }));

  return NextResponse.json({ plans: enrichedPlans });
}


export { POST, PUT, DELETE } from '@/lib/platform/plan-catalog-handlers';
