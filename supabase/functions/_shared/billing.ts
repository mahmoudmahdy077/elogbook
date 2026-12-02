/**
 * Billing delivery and eligibility rules.
 *
 * Kept dependency-free so the Deno unit test runs offline. The webhook uses
 * `decideDelivery` to tell a finished duplicate from a crashed attempt, and
 * checkout uses `isPlanEligible` to keep a plan inside its tenant type.
 */

export interface DeliveryRecord {
  processed: boolean;
}

export type DeliveryDecision = 'process' | 'skip';

/**
 * The row is written before processing. A row that never reached
 * processed=true is a crashed or failed attempt, and Stripe's retry with the
 * same event id must reprocess it; only a finished row is a real duplicate.
 */
export function decideDelivery(existing: DeliveryRecord | null): DeliveryDecision {
  if (!existing) return 'process';
  return existing.processed ? 'skip' : 'process';
}

export interface PlanRow {
  id?: string;
  tenant_type?: string | null;
}

/** A plan may only be bought by a tenant of its own type. */
export function isPlanEligible(plan: PlanRow | null, tenantType: string | null | undefined): boolean {
  if (!plan || !tenantType) return false;
  return plan.tenant_type === tenantType;
}
