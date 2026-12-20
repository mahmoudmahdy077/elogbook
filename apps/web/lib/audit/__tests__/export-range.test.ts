import { describe, it, expect } from 'vitest';
import { normalizeAuditDateRange } from '../export-range';

describe('normalizeAuditDateRange', () => {
  it('returns null bounds when no dates are provided', () => {
    expect(normalizeAuditDateRange(null, null)).toEqual({
      ok: true,
      from: null,
      to: null,
      fromIso: null,
      toIso: null,
    });
  });

  it('expands a date-only start to start of day UTC and end to end of day UTC', () => {
    const result = normalizeAuditDateRange('2026-12-19', '2026-12-19');
    expect(result).toEqual({
      ok: true,
      from: '2026-12-19',
      to: '2026-12-19',
      fromIso: '2026-12-19T00:00:00.000Z',
      toIso: '2026-12-19T23:59:59.999Z',
    });
  });

  it('keeps full ISO timestamps as given', () => {
    const result = normalizeAuditDateRange('2026-12-19T08:30:00.000Z', '2026-12-19T17:45:00.000Z');
    expect(result).toEqual({
      ok: true,
      from: '2026-12-19T08:30:00.000Z',
      to: '2026-12-19T17:45:00.000Z',
      fromIso: '2026-12-19T08:30:00.000Z',
      toIso: '2026-12-19T17:45:00.000Z',
    });
  });

  it('treats a blank string as missing', () => {
    const result = normalizeAuditDateRange('', '   ');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.fromIso).toBeNull();
      expect(result.toIso).toBeNull();
    }
  });

  it('rejects malformed date strings', () => {
    const result = normalizeAuditDateRange('19/12/2026', null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('YYYY-MM-DD');
  });

  it('rejects impossible calendar dates', () => {
    const result = normalizeAuditDateRange('2026-02-30', null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('valid date');
  });

  it('rejects an end date before the start date', () => {
    const result = normalizeAuditDateRange('2026-12-20', '2026-12-19');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('on or before');
  });

  it('uses caller-provided field labels in error messages', () => {
    const malformed = normalizeAuditDateRange('19/12/2026', null, { from: 'date_from', to: 'date_to' });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.error).toContain('date_from');

    const inverted = normalizeAuditDateRange('2026-12-20', '2026-12-19', { from: 'date_from', to: 'date_to' });
    expect(inverted.ok).toBe(false);
    if (!inverted.ok) expect(inverted.error).toBe('date_from must be on or before date_to.');
  });

  it('accepts the same day as a range', () => {
    const result = normalizeAuditDateRange('2026-12-19', '2026-12-19');
    expect(result.ok).toBe(true);
  });
});
