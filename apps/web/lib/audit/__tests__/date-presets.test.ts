import { describe, it, expect } from 'vitest';
import { auditDatePresetRanges, auditPresetDateRange } from '../date-presets';

describe('audit date presets', () => {
  it('computes inclusive UTC date-only ranges ending today', () => {
    const now = new Date('2026-12-21T12:34:56.000Z');
    expect(auditPresetDateRange('last7', now)).toEqual({ from: '2026-12-15', to: '2026-12-21' });
    expect(auditPresetDateRange('last30', now)).toEqual({ from: '2026-11-22', to: '2026-12-21' });
  });

  it('uses the UTC day even when local time is late in the day', () => {
    const now = new Date('2026-12-21T23:59:59.000Z');
    expect(auditPresetDateRange('last7', now)).toEqual({ from: '2026-12-15', to: '2026-12-21' });
  });

  it('rolls over month and year boundaries correctly', () => {
    const now = new Date('2027-01-03T08:00:00.000Z');
    expect(auditPresetDateRange('last7', now)).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(auditPresetDateRange('last30', now)).toEqual({ from: '2026-12-05', to: '2027-01-03' });
  });

  it('rejects an invalid Date', () => {
    expect(() => auditPresetDateRange('last7', new Date('not-a-date'))).toThrow(RangeError);
  });

  it('lists labelled presets with their computed ranges', () => {
    const now = new Date('2026-12-21T00:00:00.000Z');
    expect(auditDatePresetRanges(now)).toEqual([
      { id: 'last7', label: 'Last 7 days', from: '2026-12-15', to: '2026-12-21' },
      { id: 'last30', label: 'Last 30 days', from: '2026-11-22', to: '2026-12-21' },
    ]);
  });
});
