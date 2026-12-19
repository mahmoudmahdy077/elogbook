import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  readPlatformWebAnnouncements,
  savePlatformWebAnnouncement,
} from '../platform-web-announcements';
import type { AnnouncementInput } from '../web-announcements';

const TENANT_ID = '22222222-2222-4222-8222-222222222222';
const ROW = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'North maintenance',
  body: 'Sunday 02:00 UTC',
  severity: 'warning',
  active: true,
  starts_at: '2026-12-15T10:00:00.000Z',
  expires_at: null,
  revision: 1,
  tenant_id: TENANT_ID,
};

describe('platform web announcements helper', () => {
  it('selects tenant_id when listing announcements', async () => {
    const limit = vi.fn(async () => ({ data: [ROW], error: null }));
    const order = vi.fn(() => ({ limit }));
    const select = vi.fn(() => ({ order }));
    const admin = { from: vi.fn(() => ({ select })) } as unknown as SupabaseClient;

    const result = await readPlatformWebAnnouncements(admin);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.announcements).toHaveLength(1);
      expect(result.announcements[0].tenantId).toBe(TENANT_ID);
    }
    expect(select).toHaveBeenCalledWith(
      'id, title, body, severity, active, starts_at, expires_at, revision, tenant_id',
    );
  });

  it('passes p_tenant_id to the audited RPC', async () => {
    const rpc = vi.fn(async () => ({ data: ROW, error: null }));
    const admin = { rpc } as unknown as SupabaseClient;
    const input: AnnouncementInput = {
      id: null,
      title: 'North maintenance',
      body: 'Sunday 02:00 UTC',
      severity: 'warning',
      active: true,
      startsAt: null,
      expiresAt: null,
      tenantId: TENANT_ID,
    };

    const result = await savePlatformWebAnnouncement(admin, input, 'u-operator');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.announcement?.tenantId).toBe(TENANT_ID);
    expect(rpc).toHaveBeenCalledWith('save_platform_web_announcement', {
      p_id: null,
      p_title: 'North maintenance',
      p_body: 'Sunday 02:00 UTC',
      p_severity: 'warning',
      p_active: true,
      p_starts_at: null,
      p_expires_at: null,
      p_actor: 'u-operator',
      p_tenant_id: TENANT_ID,
    });
  });
});
