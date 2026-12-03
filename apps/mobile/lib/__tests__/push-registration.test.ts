import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  const deleteEq = vi.fn(async () => ({ error: null }));
  const deleteFn = vi.fn(() => ({ eq: deleteEq }));
  const from = vi.fn(() => ({ delete: deleteFn }));
  const getUser = vi.fn(async () => ({
    data: { user: { id: 'u1', app_metadata: { tenant_id: 't1' } } },
  }));
  return {
    rpc: vi.fn(async () => ({ data: null, error: null })),
    deleteEq,
    deleteFn,
    from,
    getUser,
  };
});

vi.mock('expo-notifications', () => ({
  getPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  requestPermissionsAsync: async () => ({ granted: true }),
  getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[device-1]' }),
  setNotificationHandler: () => undefined,
  setBadgeCountAsync: async () => undefined,
}));
vi.mock('expo-constants', () => ({
  default: { easConfig: { projectId: 'project-1' } },
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
}));
vi.mock('../supabase', () => ({
  supabase: {
    rpc: mocks.rpc,
    from: mocks.from,
    auth: { getUser: mocks.getUser },
  },
}));

import { registerPushToken, unregisterPushToken } from '../push';

beforeEach(() => {
  mocks.rpc.mockClear();
  mocks.deleteEq.mockClear();
  mocks.deleteFn.mockClear();
  mocks.from.mockClear();
});

describe('push registration ownership', () => {
  it('registers the device through the handover RPC, not a raw upsert', async () => {
    const result = await registerPushToken();

    expect(result.ok).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith('register_push_token', {
      p_token: 'ExponentPushToken[device-1]',
      p_platform: 'ios',
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('unregisters this device token on sign-out (own row only)', async () => {
    await unregisterPushToken();

    expect(mocks.from).toHaveBeenCalledWith('push_tokens');
    expect(mocks.deleteFn).toHaveBeenCalled();
    expect(mocks.deleteEq).toHaveBeenCalledWith('token', 'ExponentPushToken[device-1]');
  });
});
