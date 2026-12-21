import { describe, it, expect } from 'vitest';
import {
  AUDIT_PAGE_SIZE_OPTIONS,
  DEFAULT_AUDIT_PAGE_SIZE,
  parseAuditPageSize,
} from '../page-size';

describe('parseAuditPageSize', () => {
  it('accepts each whitelisted page size', () => {
    for (const size of AUDIT_PAGE_SIZE_OPTIONS) {
      expect(parseAuditPageSize(String(size))).toBe(size);
    }
  });

  it('falls back to the default for missing, malformed or out-of-range values', () => {
    expect(parseAuditPageSize(undefined)).toBe(DEFAULT_AUDIT_PAGE_SIZE);
    expect(parseAuditPageSize(null)).toBe(DEFAULT_AUDIT_PAGE_SIZE);
    expect(parseAuditPageSize('')).toBe(DEFAULT_AUDIT_PAGE_SIZE);
    expect(parseAuditPageSize('abc')).toBe(DEFAULT_AUDIT_PAGE_SIZE);
    expect(parseAuditPageSize('500')).toBe(DEFAULT_AUDIT_PAGE_SIZE);
    expect(parseAuditPageSize('-20')).toBe(DEFAULT_AUDIT_PAGE_SIZE);
  });
});
