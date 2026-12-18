import { describe, it, expect } from 'vitest';
import {
  deliveryEventTypes,
  deliveryOutcomeClass,
  deliveryOutcomeLabel,
  filterWebhookDeliveries,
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

  it('filters loaded attempts by webhook, outcome and event type', () => {
    const loaded = summarizeRecentDeliveries([
      row({ id: ID1, webhook_id: WH, event_type: 'case.approved', succeeded: true }),
      row({ id: ID2, webhook_id: ID2, event_type: 'case.rejected', succeeded: false, status_code: 500 }),
      row({ id: '55555555-5555-4555-8555-555555555555', webhook_id: WH, event_type: 'case.approved', succeeded: false, status_code: 502 }),
    ]);
    expect(filterWebhookDeliveries(loaded, {})).toHaveLength(3);
    expect(filterWebhookDeliveries(loaded, { webhookId: WH }).every((d) => d.webhookId === WH)).toBe(true);
    expect(filterWebhookDeliveries(loaded, { webhookId: WH })).toHaveLength(2);
    expect(filterWebhookDeliveries(loaded, { outcome: 'succeeded' }).map((d) => d.id)).toEqual([ID1]);
    expect(filterWebhookDeliveries(loaded, { outcome: 'failed', webhookId: WH })).toHaveLength(1);
    expect(filterWebhookDeliveries(loaded, { eventType: 'case.rejected' }).map((d) => d.id)).toEqual([ID2]);
    expect(filterWebhookDeliveries(loaded, { outcome: 'all', eventType: '' })).toHaveLength(3);
  });

  it('filters attempts for deleted webhooks using the known webhook list', () => {
    const loaded = summarizeRecentDeliveries([
      row({ id: ID1, webhook_id: WH }),
      row({ id: ID2, webhook_id: ID2 }),
    ]);
    expect(
      filterWebhookDeliveries(loaded, { onlyDeleted: true, knownWebhookIds: [WH] }).map((d) => d.id),
    ).toEqual([ID2]);
  });

  it('lists distinct event types sorted for the filter select', () => {
    const loaded = summarizeRecentDeliveries([
      row({ id: ID1, event_type: 'case.submitted' }),
      row({ id: ID2, event_type: 'case.approved' }),
      row({ id: '55555555-5555-4555-8555-555555555555', event_type: 'case.approved' }),
    ]);
    expect(deliveryEventTypes(loaded)).toEqual(['case.approved', 'case.submitted']);
  });
});
