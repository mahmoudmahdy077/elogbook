import { describe, it, expect } from 'vitest';
import {
  ALL_DELIVERY_FILTERS,
  DELIVERY_DATE_PRESET_DEFS,
  deliveryDatePresetRanges,
  deliveryPresetDateRange,
  deliveryPresetLinks,
} from '../deliveries';

describe('webhook delivery date presets', () => {
  it('computes inclusive UTC date-only ranges ending today', () => {
    const now = new Date('2026-12-21T12:34:56.000Z');
    expect(deliveryPresetDateRange('last7', now)).toEqual({ from: '2026-12-15', to: '2026-12-21' });
    expect(deliveryPresetDateRange('last30', now)).toEqual({ from: '2026-11-22', to: '2026-12-21' });
  });

  it('uses the UTC day even when local time is late in the day', () => {
    const now = new Date('2026-12-21T23:59:59.000Z');
    expect(deliveryPresetDateRange('last7', now)).toEqual({ from: '2026-12-15', to: '2026-12-21' });
  });

  it('rolls over month and year boundaries correctly', () => {
    const now = new Date('2027-01-03T08:00:00.000Z');
    expect(deliveryPresetDateRange('last7', now)).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(deliveryPresetDateRange('last30', now)).toEqual({ from: '2026-12-05', to: '2027-01-03' });
  });

  it('rejects an invalid Date', () => {
    expect(() => deliveryPresetDateRange('last7', new Date('not-a-date'))).toThrow(RangeError);
    expect(() => deliveryDatePresetRanges(new Date('not-a-date'))).toThrow(RangeError);
  });

  it('lists labelled presets with their computed ranges', () => {
    const now = new Date('2026-12-21T00:00:00.000Z');
    expect(DELIVERY_DATE_PRESET_DEFS.map((p) => ({ id: p.id, label: p.label }))).toEqual([
      { id: 'last7', label: 'Last 7 days' },
      { id: 'last30', label: 'Last 30 days' },
    ]);
    expect(deliveryDatePresetRanges(now)).toEqual([
      { id: 'last7', label: 'Last 7 days', from: '2026-12-15', to: '2026-12-21' },
      { id: 'last30', label: 'Last 30 days', from: '2026-11-22', to: '2026-12-21' },
    ]);
  });

  it('builds preset links that preserve active filters and drop the page param', () => {
    const WH = '33333333-3333-4333-8333-333333333333';
    const now = new Date('2026-12-21T12:00:00.000Z');
    const links = deliveryPresetLinks(
      'demo',
      {
        webhookId: WH,
        onlyDeleted: false,
        outcome: 'failed',
        eventType: 'case.approved',
        from: '2026-01-01',
        to: '2026-01-31',
      },
      now,
    );
    expect(links).toEqual([
      {
        id: 'last7',
        label: 'Last 7 days',
        from: '2026-12-15',
        to: '2026-12-21',
        href: `/demo/admin/webhooks?webhook=${WH}&result=failed&event=case.approved&from=2026-12-15&to=2026-12-21`,
      },
      {
        id: 'last30',
        label: 'Last 30 days',
        from: '2026-11-22',
        to: '2026-12-21',
        href: `/demo/admin/webhooks?webhook=${WH}&result=failed&event=case.approved&from=2026-11-22&to=2026-12-21`,
      },
    ]);
    expect(links[0].href).not.toContain('page=');
    expect(deliveryPresetLinks('demo', ALL_DELIVERY_FILTERS, now)[0].href).toBe(
      '/demo/admin/webhooks?from=2026-12-15&to=2026-12-21',
    );
  });
});
