import { describe, it, expect } from 'vitest';
import { tokenAuthEpoch, isSessionEpochCurrent } from '../auth-epoch';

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
});
