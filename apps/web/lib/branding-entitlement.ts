import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Plan gate for tenant white-label branding (S1-L2).
 *
 * Branding is an Institution Enterprise feature. The check mirrors the
 * existing admin plan gates (SSO, webhooks, SCIM, AI config): an active
 * subscription whose plan's `features.custom_branding` is truthy.
 * Fails closed on lookup errors, missing subscription or a non-boolean flag.
 */
export async function hasBrandingEntitlement(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from('subscriptions')
    .select('subscription_plans!inner(features)')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .maybeSingle();

  if (error || !data) return false;
  const features = (
    data as { subscription_plans?: { features?: Record<string, unknown> } | null }
  ).subscription_plans?.features;
  return features?.custom_branding === true;
}
