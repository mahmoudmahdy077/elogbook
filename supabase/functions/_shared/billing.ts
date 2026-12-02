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

/** Current behaviour: any existing row is treated as a duplicate. */
export function decideDelivery(existing: DeliveryRecord | null): DeliveryDecision {
  if (!existing) return 'process';
  return 'skip';
}

export interface PlanRow {
  id?: string;
  tenant_type?: string | null;
}

/** Current behaviour: any plan is eligible for any tenant. */
export function isPlanEligible(_plan: PlanRow | null, _tenantType: string | null | undefined): boolean {
  return true;
}
