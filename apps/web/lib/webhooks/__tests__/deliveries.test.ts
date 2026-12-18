import { describe, it, expect } from 'vitest';
import {
  deliveryOutcomeClass,
  deliveryOutcomeLabel,
  parseDeliveryRow,
  summarizeRecentDeliveries,
} from '../deliveries';

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const WH = '33333333-3333-4333-8333-333333333333';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: ID1,
    webhook_id: WH,
    event_type: 'case.approved',
    status_code: 200,
    succeeded: true,
    attempted_at: '2026-12-18T01:00:00.000Z',
    completed_at: '2026-12-18T01:00:01.000Z',
    ...overrides,
  };
}

describe('webhook delivery helpers', () => {
  it('parses a valid delivery row', () => {
    expect(parseDeliveryRow(row())).toEqual({
      id: ID1,
      webhookId: WH,
      eventType: 'case.approved',
      statusCode: 200,
      succeeded: true,
      attemptedAt: '2026-12-18T01:00:00.000Z',
      completedAt: '2026-12-18T01:00:01.000Z',
    });
  });

  it('rejects malformed rows and invalid dates', () => {
    expect(parseDeliveryRow(null)).toBeNull();
    expect(parseDeliveryRow([])).toBeNull();
    expect(parseDeliveryRow(row({ id: 'not-a-uuid' }))).toBeNull();
    expect(parseDeliveryRow(row({ webhook_id: 'nope' }))).toBeNull();
    expect(parseDeliveryRow(row({ event_type: ' ' }))).toBeNull();
    expect(parseDeliveryRow(row({ succeeded: 'yes' }))).toBeNull();
    expect(parseDeliveryRow(row({ attempted_at: 'not-a-date' }))).toBeNull();
  });

  it('keeps missing status/completed as null', () => {
    const parsed = parseDeliveryRow(row({ status_code: null, completed_at: null }));
    expect(parsed?.statusCode).toBeNull();
    expect(parsed?.completedAt).toBeNull();
  });

  it('sorts newest first, filters invalid rows and caps the limit', () => {
    const rows = [
      row({ id: ID1, attempted_at: '2026-12-18T01:00:00.000Z' }),
      row({ id: ID2, attempted_at: '2026-12-18T03:00:00.000Z' }),
      row({ id: 'bad' }),
    ];
    const out = summarizeRecentDeliveries(rows, 1);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe(ID2);
    expect(summarizeRecentDeliveries(rows)).toHaveLength(2);
    expect(summarizeRecentDeliveries('not-an-array')).toEqual([]);
  });

  it('labels outcomes for delivered, failed status and no response', () => {
    expect(deliveryOutcomeLabel({ succeeded: true, statusCode: 200, completedAt: 'x' })).toBe('Delivered (200)');
    expect(deliveryOutcomeLabel({ succeeded: false, statusCode: 500, completedAt: null })).toBe('Failed (500)');
    expect(deliveryOutcomeLabel({ succeeded: false, statusCode: null, completedAt: null })).toBe('No response');
    expect(deliveryOutcomeLabel({ succeeded: false, statusCode: null, completedAt: 'x' })).toBe('Failed');
  });

  it('uses success/danger classes', () => {
    expect(deliveryOutcomeClass({ succeeded: true })).toContain('success');
    expect(deliveryOutcomeClass({ succeeded: false })).toContain('danger');
  });
});
