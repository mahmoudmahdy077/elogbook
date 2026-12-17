import { describe, it, expect } from 'vitest';
import {
  INVITABLE_ROLES,
  INVITE_ROLE_HINT,
  MAX_BULK_INVITES,
  parseBulkInviteEmails,
  summarizeBulkInvites,
} from '../bulk';

describe('invitable roles', () => {
  it('only offers roles the invite API accepts', () => {
    expect(INVITABLE_ROLES.map((r) => r.value)).toEqual(['resident', 'supervisor']);
    expect(INVITE_ROLE_HINT).toMatch(/MFA/);
  });
});

describe('parseBulkInviteEmails', () => {
  it('splits on newlines, commas and semicolons and normalizes case', () => {
    const result = parseBulkInviteEmails(' A@Hospital.org\nb@hospital.org, c@hospital.org; d@hospital.org ');
    expect(result.valid).toEqual([
      'a@hospital.org',
      'b@hospital.org',
      'c@hospital.org',
      'd@hospital.org',
    ]);
    expect(result.invalid).toEqual([]);
    expect(result.duplicates).toBe(0);
    expect(result.overflow).toBe(0);
  });

  it('deduplicates case-insensitively and reports invalid entries', () => {
    const result = parseBulkInviteEmails('a@x.org\nA@x.org\nnot-an-email\nb@x.org\nbroken@');
    expect(result.valid).toEqual(['a@x.org', 'b@x.org']);
    expect(result.duplicates).toBe(1);
    expect(result.invalid).toEqual(['not-an-email', 'broken@']);
  });

  it('caps the list at the batch limit and reports overflow', () => {
    const input = Array.from({ length: MAX_BULK_INVITES + 3 }, (_, i) => `u${i}@x.org`).join('\n');
    const result = parseBulkInviteEmails(input);
    expect(result.valid).toHaveLength(MAX_BULK_INVITES);
    expect(result.overflow).toBe(3);
  });

  it('returns empty results for blank input', () => {
    expect(parseBulkInviteEmails('  ,, \n ; ')).toEqual({
      valid: [],
      invalid: [],
      duplicates: 0,
      overflow: 0,
    });
  });
});

describe('summarizeBulkInvites', () => {
  it('reports successes and failures', () => {
    expect(
      summarizeBulkInvites({
        invited: ['a@x.org', 'b@x.org'],
        failed: [{ email: 'c@x.org', error: 'SMTP not configured' }],
      }),
    ).toBe('Invited 2 of 3 users, 1 failed');
  });

  it('reports a clean batch without a failure suffix', () => {
    expect(summarizeBulkInvites({ invited: ['a@x.org'], failed: [] })).toBe(
      'Invited 1 of 1 users',
    );
  });
});
