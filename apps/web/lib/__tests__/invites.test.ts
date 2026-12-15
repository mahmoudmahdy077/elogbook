import { describe, it, expect } from 'vitest';
import {
  DEFAULT_INVITE_TTL_DAYS,
  MAX_INVITE_TTL_DAYS,
  MIN_INVITE_TTL_DAYS,
  evaluateInvite,
  inviteExpiresAt,
  inviteTtlDays,
} from '../invites';

function env(value?: string): Record<string, string | undefined> {
  return value === undefined ? {} : { INVITE_TTL_DAYS: value };
}

describe('invite window policy', () => {
  it('defaults to seven days', () => {
    expect(inviteTtlDays(env())).toBe(DEFAULT_INVITE_TTL_DAYS);
    expect(DEFAULT_INVITE_TTL_DAYS).toBe(7);
  });

  it('reads INVITE_TTL_DAYS and clamps it to 1..30', () => {
    expect(inviteTtlDays(env('2'))).toBe(2);
    expect(inviteTtlDays(env('0'))).toBe(MIN_INVITE_TTL_DAYS);
    expect(inviteTtlDays(env('-4'))).toBe(MIN_INVITE_TTL_DAYS);
    expect(inviteTtlDays(env('3650'))).toBe(MAX_INVITE_TTL_DAYS);
    expect(inviteTtlDays(env('not-a-number'))).toBe(DEFAULT_INVITE_TTL_DAYS);
  });

  it('computes expiry from the supplied clock', () => {
    const now = new Date('2026-12-03T00:00:00.000Z');
    expect(inviteExpiresAt(now, 7).toISOString()).toBe('2026-12-10T00:00:00.000Z');
  });

  it('evaluates pending, expired and consumed rows', () => {
    const now = new Date('2026-12-03T00:00:00.000Z');
    expect(evaluateInvite({ status: 'pending', expires_at: '2026-12-10T00:00:00.000Z' }, now)).toBe('valid');
    expect(evaluateInvite({ status: 'pending', expires_at: '2026-12-02T23:59:59.000Z' }, now)).toBe('expired');
    expect(evaluateInvite({ status: 'pending', expires_at: null }, now)).toBe('expired');
    expect(evaluateInvite({ status: 'expired', expires_at: '2026-12-10T00:00:00.000Z' }, now)).toBe('expired');
    expect(evaluateInvite({ status: 'accepted', expires_at: '2026-12-10T00:00:00.000Z' }, now)).toBe('used');
  });
});
