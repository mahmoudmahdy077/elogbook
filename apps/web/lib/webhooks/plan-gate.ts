/**
 * Shared plan gate for tenant webhooks.
 *
 * The webhooks admin surface is Enterprise-only (`features.webhooks`). GET
 * already checked the plan, but every mutation handler (create/update/delete,
 * test send, redeliver) must enforce the same gate server-side so a tenant on
 * a lower plan cannot bypass the UI and write webhook rows or trigger egress.
 */
export async function tenantHasWebhooksPlan(
  // The Supabase client is passed as a structural type to avoid coupling this
  // helper to the generated Database types.
  supabase: {
    from: (table: string) => unknown;
  },
  tenantId: string,
): Promise<boolean> {
  const query = supabase.from('subscriptions') as {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        eq: (column: string, value: string) => {
          maybeSingle: () => Promise<{
            data: { subscription_plans?: { features?: Record<string, unknown> | null } | null } | null;
          }>;
        };
      };
    };
  };
  const { data: sub } = await query
    .select('subscription_plans!inner(features)')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .maybeSingle();
  const features = sub?.subscription_plans?.features ?? null;
  return Boolean(features?.webhooks);
}

export const WEBHOOKS_PLAN_ERROR = 'Not available on your plan';
