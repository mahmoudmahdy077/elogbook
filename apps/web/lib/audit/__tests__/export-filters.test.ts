import { describe, it, expect } from 'vitest';
import { parseAuditExportFilters, SUSPICIOUS_AUDIT_ACTIONS } from '../export-filters';

function params(record: Record<string, string> = {}) {
  return new URLSearchParams(record);
}

describe('parseAuditExportFilters', () => {
  it('returns empty filters when no filter params are supplied', () => {
    const result = parseAuditExportFilters(params());
    expect(result).toEqual({
      ok: true,
      filters: { actionType: null, resourceType: null, userId: null, view: null },
    });
  });

  it('trims and accepts valid action, resource, user and suspicious view filters', () => {
    const result = parseAuditExportFilters(
      params({
        action_type: ' audit_export ',
        resource_type: 'case_entries',
        user_id: '11111111-1111-4111-8111-111111111111',
        view: 'suspicious',
      }),
    );
    expect(result).toEqual({
      ok: true,
      filters: {
        actionType: 'audit_export',
        resourceType: 'case_entries',
        userId: '11111111-1111-4111-8111-111111111111',
        view: 'suspicious',
      },
    });
  });

  it('rejects a malformed user id', () => {
    const result = parseAuditExportFilters(params({ user_id: 'not-a-uuid' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('user_id');
  });

  it('rejects malformed action or resource filter tokens', () => {
    expect(parseAuditExportFilters(params({ action_type: 'drop table' })).ok).toBe(false);
    expect(parseAuditExportFilters(params({ resource_type: 'a,b' })).ok).toBe(false);
  });

  it('rejects an unknown view value', () => {
    const result = parseAuditExportFilters(params({ view: 'everything' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('view');
  });

  it('keeps the suspicious action allowlist stable', () => {
    expect(SUSPICIOUS_AUDIT_ACTIONS).toContain('login_failed');
    expect(SUSPICIOUS_AUDIT_ACTIONS).toContain('audit_export');
  });
});
