import { describe, it, expect } from 'vitest';
import { mergeAppMetadata } from '../app-metadata';

describe('mergeAppMetadata', () => {
  it('keeps tenant_id, auth_epoch and provider when only the role changes', () => {
    const merged = mergeAppMetadata(
      { tenant_id: 'tenant-a', user_role: 'resident', auth_epoch: 3, provider: 'email', providers: ['email'] },
      { user_role: 'director' },
    );

    expect(merged).toEqual({
      tenant_id: 'tenant-a',
      user_role: 'director',
      auth_epoch: 3,
      provider: 'email',
      providers: ['email'],
    });
  });

  it('works when there is no current metadata', () => {
    expect(mergeAppMetadata(null, { user_role: 'supervisor' })).toEqual({ user_role: 'supervisor' });
  });
});
