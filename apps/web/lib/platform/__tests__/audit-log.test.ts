import { describe, it, expect, vi } from 'vitest';
import {
  actionLabel,
  parseAuditLimit,
  parseAuditLogRow,
  readPlatformAuditLog,
  shortActor,
} from '../audit-log';

const ACTOR = '11111111-1111-4111-8111-111111111111';
const ROW = {
  id: '22222222-2222-4222-8222-222222222222',
  actor_user_id: ACTOR,
  action: 'web_maintenance_update',
  resource_type: 'platform_web_maintenance',
  resource_id: 'true',
  before_state: { mode: 'off' },
  after_state: { mode: 'full' },
  metadata: null,
  created_at: '2026-12-17T10:00:00.000Z',
};

describe('platform audit log helpers', () => {
  it('parses a valid audit row and keeps before/after states', () => {
    const entry = parseAuditLogRow(ROW);
    expect(entry).toEqual({
      id: ROW.id,
      actorId: ACTOR,
      action: 'web_maintenance_update',
      resourceType: 'platform_web_maintenance',
      resourceId: 'true',
      beforeState: { mode: 'off' },
      afterState: { mode: 'full' },
      metadata: null,
      createdAt: ROW.created_at,
    });
  });

  it('rejects rows with a malformed actor, missing action or invalid timestamp', () => {
    expect(parseAuditLogRow({ ...ROW, actor_user_id: 'not-a-uuid' })).toBeNull();
    expect(parseAuditLogRow({ ...ROW, action: '' })).toBeNull();
    expect(parseAuditLogRow({ ...ROW, resource_type: '' })).toBeNull();
    expect(parseAuditLogRow({ ...ROW, created_at: 'not-a-date' })).toBeNull();
    expect(parseAuditLogRow(null)).toBeNull();
    expect(parseAuditLogRow([])).toBeNull();
  });

  it('clamps the requested limit between 1 and 100 and defaults to 25', () => {
    expect(parseAuditLimit(undefined)).toBe(25);
    expect(parseAuditLimit('10')).toBe(10);
    expect(parseAuditLimit('0')).toBe(1);
    expect(parseAuditLimit('500')).toBe(100);
    expect(parseAuditLimit('nope')).toBe(25);
  });

  it('gives friendly labels and short actor ids', () => {
    expect(actionLabel('web_maintenance_update')).toBe('Web maintenance updated');
    expect(actionLabel('custom_action')).toBe('custom action');
    expect(shortActor(ACTOR)).toBe('11111111');
  });

  it('reads rows newest first and drops malformed rows', async () => {
    const order = vi.fn(() => ({ limit: vi.fn(async () => ({ data: [ROW, { bad: true }], error: null })) }));
    const select = vi.fn(() => ({ order }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never, { limit: 10 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.entries).toHaveLength(1);
    expect(from).toHaveBeenCalledWith('platform_audit_logs');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('applies the action filter when provided', async () => {
    const limit = vi.fn(async () => ({ data: [], error: null }));
    const order = vi.fn(() => ({ limit }));
    const filtered = { order };
    const eq = vi.fn(() => filtered);
    const select = vi.fn(() => ({ eq, order }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never, {
      limit: 5,
      action: 'tenant_status_change',
    });
    expect(result).toEqual({ ok: true, entries: [] });
    expect(eq).toHaveBeenCalledWith('action', 'tenant_status_change');
  });

  it('returns the database error message', async () => {
    const limit = vi.fn(async () => ({ data: null, error: { message: 'boom' } }));
    const order = vi.fn(() => ({ limit }));
    const select = vi.fn(() => ({ order }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never);
    expect(result).toEqual({ ok: false, error: 'boom' });
  });
});
