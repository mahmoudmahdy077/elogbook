import { describe, it, expect } from 'vitest';
import {
  filterPlatformUsers,
  parsePlatformUserLimit,
  parsePlatformUserRow,
  roleLabel,
  type PlatformUserItem,
} from '../user-directory';

const ROW = {
  id: 'profile-1',
  tenant_id: 'tenant-1',
  role: 'institution_admin',
  full_name: 'Mona Hassan',
  status: 'active',
  created_at: '2026-12-17T10:00:00.000Z',
  tenants: { name: 'Cairo University Hospital', slug: 'cairo-university' },
};

describe('platform user directory helpers', () => {
  it('parses a joined profile row into a display item without auth user ids', () => {
    const parsed = parsePlatformUserRow(ROW);
    expect(parsed).toEqual({
      id: 'profile-1',
      fullName: 'Mona Hassan',
      role: 'institution_admin',
      status: 'active',
      tenantId: 'tenant-1',
      tenantName: 'Cairo University Hospital',
      tenantSlug: 'cairo-university',
      createdAt: '2026-12-17T10:00:00.000Z',
    });
    expect(parsed && 'user_id' in parsed).toBe(false);
  });

  it('handles array-shaped tenant joins and missing optional fields', () => {
    const parsed = parsePlatformUserRow({
      id: 'profile-2',
      tenant_id: 'tenant-2',
      role: 'resident',
      full_name: '',
      tenants: [{ name: 'Ain Shams', slug: 'ain-shams' }],
    });
    expect(parsed).toMatchObject({
      fullName: 'Unnamed user',
      status: 'active',
      tenantName: 'Ain Shams',
      tenantSlug: 'ain-shams',
    });
  });

  it('returns null when required keys are missing', () => {
    expect(parsePlatformUserRow(null)).toBeNull();
    expect(parsePlatformUserRow({ ...ROW, id: '' })).toBeNull();
    expect(parsePlatformUserRow({ ...ROW, tenant_id: undefined })).toBeNull();
    expect(parsePlatformUserRow({ ...ROW, role: '' })).toBeNull();
  });

  it('clamps list limits to 1-200 with default 100', () => {
    expect(parsePlatformUserLimit(undefined)).toBe(100);
    expect(parsePlatformUserLimit('')).toBe(100);
    expect(parsePlatformUserLimit('xyz')).toBe(100);
    expect(parsePlatformUserLimit('0')).toBe(1);
    expect(parsePlatformUserLimit('500')).toBe(200);
    expect(parsePlatformUserLimit('25')).toBe(25);
  });

  it('filters by name, role, status, and tenant without case sensitivity', () => {
    const users: PlatformUserItem[] = [
      {
        id: 'a',
        fullName: 'Mona Hassan',
        role: 'institution_admin',
        status: 'active',
        tenantId: 't1',
        tenantName: 'Cairo University Hospital',
        tenantSlug: 'cairo-university',
        createdAt: '',
      },
      {
        id: 'b',
        fullName: 'Omar Ali',
        role: 'resident',
        status: 'deactivated',
        tenantId: 't2',
        tenantName: 'Ain Shams',
        tenantSlug: 'ain-shams',
        createdAt: '',
      },
    ];
    expect(filterPlatformUsers(users, '')).toHaveLength(2);
    expect(filterPlatformUsers(users, 'MONA').map((u) => u.id)).toEqual(['a']);
    expect(filterPlatformUsers(users, 'resident').map((u) => u.id)).toEqual(['b']);
    expect(filterPlatformUsers(users, 'aint').map((u) => u.id)).toEqual([]);
    expect(filterPlatformUsers(users, 'ain-shams').map((u) => u.id)).toEqual(['b']);
    expect(filterPlatformUsers(users, 'deactivated').map((u) => u.id)).toEqual(['b']);
  });

  it('formats role labels', () => {
    expect(roleLabel('institution_admin')).toBe('institution admin');
  });
});
