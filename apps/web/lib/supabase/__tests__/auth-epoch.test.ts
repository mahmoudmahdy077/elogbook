import { describe, it, expect } from 'vitest';
import { tokenAuthEpoch, isSessionEpochCurrent, jwtAuthEpoch, isTokenEpochCurrent } from '../auth-epoch';

describe('auth epoch comparison', () => {
  it('treats a missing claim as epoch 0 (pre-migration tokens)', () => {
    expect(tokenAuthEpoch({ app_metadata: {} })).toBe(0);
    expect(tokenAuthEpoch({})).toBe(0);
  });

  it('accepts a token whose claim matches the profile epoch', () => {
    expect(isSessionEpochCurrent({ app_metadata: { auth_epoch: 3 } }, { auth_epoch: 3 })).toBe(true);
  });

  it('rejects a token minted before a role change', () => {
    expect(isSessionEpochCurrent({ app_metadata: { auth_epoch: 0 } }, { auth_epoch: 1 })).toBe(false);
  });

  it('rejects a token with a future epoch (profile reset/restore)', () => {
    expect(isSessionEpochCurrent({ app_metadata: { auth_epoch: 5 } }, { auth_epoch: 4 })).toBe(false);
  });

  it('parses a numeric string claim', () => {
    expect(tokenAuthEpoch({ app_metadata: { auth_epoch: '2' } })).toBe(2);
    expect(isSessionEpochCurrent({ app_metadata: { auth_epoch: '2' } }, { auth_epoch: 2 })).toBe(true);
  });

  it('reads the epoch from the token payload, not the user record', () => {
    const payload = Buffer.from(JSON.stringify({ app_metadata: { auth_epoch: 2 } })).toString('base64url');
    const token = `header.${payload}.signature`;
    expect(jwtAuthEpoch(token)).toBe(2);
    expect(jwtAuthEpoch(undefined)).toBe(0);
    expect(jwtAuthEpoch('not-a-jwt')).toBe(0);
    expect(isTokenEpochCurrent(token, { auth_epoch: 2 })).toBe(true);
    expect(isTokenEpochCurrent(token, { auth_epoch: 3 })).toBe(false);
  });
});
