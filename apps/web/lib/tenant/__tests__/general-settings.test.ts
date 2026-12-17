import { describe, it, expect } from 'vitest';
import { normalizeInstitutionName } from '../general-settings';

describe('normalizeInstitutionName', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeInstitutionName('  Cairo   University Hospital  ')).toEqual({
      ok: true,
      value: 'Cairo University Hospital',
    });
  });

  it('rejects non-strings, too-short and too-long names', () => {
    expect(normalizeInstitutionName(null).ok).toBe(false);
    expect(normalizeInstitutionName(42).ok).toBe(false);
    expect(normalizeInstitutionName(' A ').ok).toBe(false);
    expect(normalizeInstitutionName('x'.repeat(121)).ok).toBe(false);
  });

  it('rejects control characters', () => {
    expect(normalizeInstitutionName('Bad\u0000Name').ok).toBe(false);
    expect(normalizeInstitutionName('Line\nBreak').ok).toBe(false);
  });

  it('accepts Arabic and accented names at the boundaries', () => {
    expect(normalizeInstitutionName('مستشفى القاهرة').ok).toBe(true);
    expect(normalizeInstitutionName('Hôpital Saint-Luc').ok).toBe(true);
    expect(normalizeInstitutionName('AB')).toEqual({ ok: true, value: 'AB' });
  });
});
