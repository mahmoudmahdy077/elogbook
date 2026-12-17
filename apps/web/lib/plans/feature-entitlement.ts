import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Shared plan-feature gate for tenant admin integration pages (S1-L4).
 *
 * Reads the tenant's active subscription and returns the plan's `features`
 * object. Fails closed on lookup errors, missing subscriptions or malformed
 * rows: callers get null and must treat the feature as unavailable.
 */
export async function getActivePlanFeatures(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase
    .from('subscriptions')
    .select('subscription_plans!inner(features)')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .maybeSingle();

  if (error || !data) return null;
  const features = (
    data as { subscription_plans?: { features?: Record<string, unknown> } | null }
  ).subscription_plans?.features;
  if (!features || typeof features !== 'object' || Array.isArray(features)) return null;
  return features;
}

/**
 * True only when the active plan explicitly enables the feature. Mirrors the
 * strict `=== true` checks already used by the admin API routes.
 */
export function isPlanFeatureEnabled(
  features: Record<string, unknown> | null,
  feature: string,
): boolean {
  return features?.[feature] === true;
}
