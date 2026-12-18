import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';

interface CustomFeatureInput {
  key?: unknown;
  value?: unknown;
}

function normalizeCustomFeatures(value: unknown): Array<{ key: string; value: unknown }> | null {
  if (!Array.isArray(value)) return null;
  const out: Array<{ key: string; value: unknown }> = [];
  for (const item of value as CustomFeatureInput[]) {
    const key = typeof item?.key === 'string' ? item.key.trim() : '';
    if (!key) continue;
    out.push({ key, value: item.value === undefined ? true : item.value });
  }
  return out;
}

function mapRpcError(message: string): { status: number; error: string } {
  if (message.includes('Plan not found')) return { status: 404, error: 'Plan not found' };
  if (message.includes('slug already exists')) {
    return { status: 409, error: 'A plan with this slug already exists' };
  }
  if (
    message.includes('Cannot delete default plans') ||
    message.includes('active subscriptions use this plan') ||
    message.includes('price_monthly') ||
    message.includes('plan slug') ||
    message.includes('plan name') ||
    message.includes('tenant_type') ||
    message.includes('features') ||
    message.includes('Plan id is required')
  ) {
    return { status: 400, error: message };
  }
  return { status: 500, error: message };
}

export async function POST(request: NextRequest) {
  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > 64 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 });

  // Plan catalogue is installation-global: only an active platform operator
  // (MFA-verified, from the platform_admins registry) may mutate it.
  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  const body = await request.json();
  const { name, slug, price_monthly, features, tenant_type, max_residents, custom_features, stripe_price_id } = body;

  if (!name || !slug || price_monthly === undefined || !tenant_type) {
    return NextResponse.json({ error: 'name, slug, price_monthly, and tenant_type are required' }, { status: 400 });
  }

  // Check slug uniqueness
  const { data: existing } = await supabase
    .from('subscription_plans')
    .select('id')
    .eq('slug', slug)
    .maybeSingle();

  if (existing) {
    return NextResponse.json({ error: 'A plan with this slug already exists' }, { status: 409 });
  }

  // Create plan + custom features + platform audit row in one transaction.
  const { data: plan, error } = await supabase.rpc('platform_save_subscription_plan', {
    p_id: null,
    p_name: name,
    p_slug: slug,
    p_price_monthly: price_monthly,
    p_features: features || {},
    p_tenant_type: tenant_type,
    p_max_residents: max_residents ?? null,
    p_custom_features: normalizeCustomFeatures(custom_features),
    p_stripe_price_id: typeof stripe_price_id === 'string' && stripe_price_id.trim() ? stripe_price_id.trim() : null,
  });

  if (error) {
    const mapped = mapRpcError(error.message);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ plan }, { status: 201 });
}

export async function PUT(request: NextRequest) {
  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > 64 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 });

  // Plan catalogue is installation-global: only an active platform operator
  // (MFA-verified, from the platform_admins registry) may mutate it.
  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  const body = await request.json();
  const { id, name, slug, price_monthly, features, tenant_type, max_residents, custom_features, stripe_price_id } = body;

  if (!id) {
    return NextResponse.json({ error: 'Plan id is required' }, { status: 400 });
  }

  // Check plan exists
  const { data: existingPlan } = await supabase
    .from('subscription_plans')
    .select('*')
    .eq('id', id)
    .single();

  if (!existingPlan) {
    return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
  }

  const current = existingPlan as Record<string, unknown>;
  const merged = {
    name: name !== undefined ? name : current.name,
    slug: slug !== undefined ? slug : current.slug,
    price_monthly: price_monthly !== undefined ? price_monthly : current.price_monthly,
    features: features !== undefined ? features : (current.features ?? {}),
    tenant_type: tenant_type !== undefined ? tenant_type : current.tenant_type,
    max_residents: max_residents !== undefined ? max_residents : current.max_residents,
    stripe_price_id:
      stripe_price_id !== undefined
        ? typeof stripe_price_id === 'string' && stripe_price_id.trim()
          ? stripe_price_id.trim()
          : null
        : current.stripe_price_id,
  };

  // Update plan + replace custom features + platform audit row in one transaction.
  const { error } = await supabase.rpc('platform_save_subscription_plan', {
    p_id: id,
    p_name: merged.name,
    p_slug: merged.slug,
    p_price_monthly: merged.price_monthly,
    p_features: merged.features,
    p_tenant_type: merged.tenant_type,
    p_max_residents: merged.max_residents ?? null,
    p_custom_features: Array.isArray(custom_features) ? normalizeCustomFeatures(custom_features) : null,
    p_stripe_price_id: merged.stripe_price_id ?? null,
  });

  if (error) {
    const mapped = mapRpcError(error.message);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ success: true });
}

export async function DELETE(request: NextRequest) {
  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > 64 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 });

  // Plan catalogue is installation-global: only an active platform operator
  // (MFA-verified, from the platform_admins registry) may mutate it.
  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  const { searchParams } = new URL(request.url);
  const planId = searchParams.get('id');

  if (!planId) {
    return NextResponse.json({ error: 'Plan id is required' }, { status: 400 });
  }

  // Pre-checks keep the user-facing messages; the RPC re-checks them under a row lock.
  const { count } = await supabase
    .from('subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('plan_id', planId)
    .eq('status', 'active');

  if (count && count > 0) {
    return NextResponse.json({ error: `Cannot delete: ${count} active subscriptions use this plan` }, { status: 409 });
  }

  // Only allow deleting custom plans
  const { data: plan } = await supabase
    .from('subscription_plans')
    .select('is_custom')
    .eq('id', planId)
    .single();

  if (!plan?.is_custom) {
    return NextResponse.json({ error: 'Cannot delete default plans' }, { status: 400 });
  }

  const { error } = await supabase.rpc('platform_delete_subscription_plan', { p_id: planId });

  if (error) {
    const mapped = mapRpcError(error.message);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ success: true });
}
