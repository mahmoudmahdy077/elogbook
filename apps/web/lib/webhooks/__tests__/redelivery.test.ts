import { describe, it, expect } from 'vitest';
import {
  buildRedeliveryHeaders,
  isValidDeliveryId,
  MAX_STORED_WEBHOOK_BODY,
  parseRedeliverRequest,
  storedPayloadProblem,
} from '../redelivery';

const DELIVERY_ID = '11111111-1111-4111-8111-111111111111';

describe('webhook redelivery helpers', () => {
  it('validates delivery ids', () => {
    expect(isValidDeliveryId(DELIVERY_ID)).toBe(true);
    expect(isValidDeliveryId(DELIVERY_ID.toUpperCase())).toBe(true);
    expect(isValidDeliveryId('not-a-uuid')).toBe(false);
    expect(isValidDeliveryId(null)).toBe(false);
    expect(isValidDeliveryId(42)).toBe(false);
  });

  it('parses a redeliver request body', () => {
    expect(parseRedeliverRequest({ delivery_id: DELIVERY_ID })).toEqual({
      ok: true,
      deliveryId: DELIVERY_ID,
    });
  });

  it('rejects malformed redeliver request bodies with 400', () => {
    for (const body of [null, undefined, [], {}, { delivery_id: 'nope' }, { delivery_id: 12 }]) {
      const parsed = parseRedeliverRequest(body);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.status).toBe(400);
        expect(parsed.error).toContain('delivery_id');
      }
    }
  });

  it('accepts a complete stored payload', () => {
    expect(
      storedPayloadProblem({
        event_type: 'case.approved',
        event_id: 'evt-1',
        request_body: '{"event_type":"case.approved"}',
      }),
    ).toBeNull();
  });

  it('rejects missing, blank, truncated or incomplete stored payloads', () => {
    expect(
      storedPayloadProblem({ event_type: 'case.approved', event_id: 'evt-1', request_body: null }),
    ).toContain('no stored request payload');
    expect(
      storedPayloadProblem({ event_type: 'case.approved', event_id: 'evt-1', request_body: '   ' }),
    ).toContain('no stored request payload');
    expect(
      storedPayloadProblem({
        event_type: 'case.approved',
        event_id: 'evt-1',
        request_body: 'x'.repeat(MAX_STORED_WEBHOOK_BODY),
      }),
    ).toContain('truncated');
    expect(
      storedPayloadProblem({ event_type: ' ', event_id: 'evt-1', request_body: '{}' }),
    ).toContain('event type');
    expect(
      storedPayloadProblem({ event_type: 'case.approved', event_id: '', request_body: '{}' }),
    ).toContain('event id');
    expect(storedPayloadProblem(null)).toContain('no stored request payload');
  });

  it('builds the signed redelivery headers from the stored event identifiers', () => {
    expect(buildRedeliveryHeaders('case.approved', 'evt-1', 'abc123')).toEqual({
      'Content-Type': 'application/json',
      'X-E-Logbook-Event': 'case.approved',
      'X-E-Logbook-Event-Id': 'evt-1',
      'X-E-Logbook-Signature': 'sha256=abc123',
      'User-Agent': 'E-Logbook-Webhook/1.0',
    });
  });
});
