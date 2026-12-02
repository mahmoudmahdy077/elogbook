import { assertEquals } from 'jsr:@std/assert';
import { decideDelivery, isPlanEligible } from './billing.ts';

Deno.test('a finished event is a duplicate', () => {
  assertEquals(decideDelivery({ processed: true }), 'skip');
});

Deno.test('an event that never finished is claimed again', () => {
  // The row is written before processing. A crash or a thrown handler leaves
  // processed=false; Stripe's retry must reprocess it, not be swallowed.
  assertEquals(decideDelivery({ processed: false }), 'process');
});

Deno.test('a new event is processed', () => {
  assertEquals(decideDelivery(null), 'process');
});

Deno.test('a plan is eligible only inside its tenant type', () => {
  assertEquals(isPlanEligible({ tenant_type: 'institution' }, 'institution'), true);
  assertEquals(isPlanEligible({ tenant_type: 'individual' }, 'institution'), false);
  assertEquals(isPlanEligible({ tenant_type: 'institution' }, 'individual'), false);
});

Deno.test('a missing plan or tenant type is not eligible', () => {
  assertEquals(isPlanEligible(null, 'institution'), false);
  assertEquals(isPlanEligible({ tenant_type: 'institution' }, null), false);
  assertEquals(isPlanEligible({ tenant_type: 'institution' }, undefined), false);
});
