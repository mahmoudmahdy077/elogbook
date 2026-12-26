import { describe, it, expect, vi } from 'vitest';
import {
  actionLabel,
  AUDIT_DATE_PRESETS,
  auditPageRange,
  auditPresetDateRange,
  isAuditActorFilter,
  isAuditResourceFilter,
  MAX_AUDIT_PAGE,
  parseAuditLimit,
  parseAuditLogRow,
  parseAuditPage,
  platformAuditExportHref,
  readPlatformAuditLog,
  resolvePlatformAuditActorNames,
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
    expect(actionLabel('tenant_created')).toBe('Tenant created');
    expect(actionLabel('custom_action')).toBe('custom action');
    expect(shortActor(ACTOR)).toBe('11111111');
  });

  it('clamps page numbers and computes the extra-row range', () => {
    expect(parseAuditPage(undefined)).toBe(1);
    expect(parseAuditPage('3')).toBe(3);
    expect(parseAuditPage('0')).toBe(1);
    expect(parseAuditPage('-2')).toBe(1);
    expect(parseAuditPage('abc')).toBe(1);
    expect(parseAuditPage('2.5')).toBe(1);
    expect(parseAuditPage('5000')).toBe(MAX_AUDIT_PAGE);
    expect(auditPageRange(25, 2)).toEqual({ from: 25, to: 50, safeLimit: 25, safePage: 2 });
    expect(auditPageRange(500, 0)).toEqual({ from: 0, to: 100, safeLimit: 100, safePage: 1 });
  });

  it('reads rows newest first, drops malformed rows and reports page state', async () => {
    const range = vi.fn(async () => ({ data: [ROW, { bad: true }], error: null }));
    const order2 = vi.fn(() => ({ range }));
    const order1 = vi.fn(() => ({ order: order2 }));
    const select = vi.fn(() => ({ order: order1 }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never, { limit: 10 });
    expect(result).toEqual({
      ok: true,
      entries: [expect.objectContaining({ id: ROW.id })],
      page: 1,
      hasNext: false,
    });
    expect(from).toHaveBeenCalledWith('platform_audit_logs');
    expect(order1).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(order2).toHaveBeenCalledWith('id', { ascending: false });
    expect(range).toHaveBeenCalledWith(0, 10);
  });

  it('detects a next page from the extra row and offsets by page', async () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({
      ...ROW,
      id: `22222222-2222-4222-8222-22222222222${i}`,
    }));
    const range = vi.fn(async () => ({ data: rows, error: null }));
    const order2 = vi.fn(() => ({ range }));
    const order1 = vi.fn(() => ({ order: order2 }));
    const select = vi.fn(() => ({ order: order1 }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never, { limit: 5, page: 3 });
    expect(range).toHaveBeenCalledWith(10, 15);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entries).toHaveLength(5);
      expect(result.page).toBe(3);
      expect(result.hasNext).toBe(true);
    }
  });

  it('applies the action filter when provided', async () => {
    const range = vi.fn(async () => ({ data: [], error: null }));
    const order2 = vi.fn(() => ({ range }));
    const order1 = vi.fn(() => ({ order: order2 }));
    const eq = vi.fn(() => ({ order: order1 }));
    const select = vi.fn(() => ({ eq, order: order1 }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never, {
      limit: 5,
      action: 'tenant_status_change',
      page: 2,
    });
    expect(result).toEqual({ ok: true, entries: [], page: 2, hasNext: false });
    expect(eq).toHaveBeenCalledWith('action', 'tenant_status_change');
    expect(range).toHaveBeenCalledWith(5, 10);
  });

  it('applies inclusive created_at date bounds when provided', async () => {
    const range = vi.fn(async () => ({ data: [], error: null }));
    const order2 = vi.fn(() => ({ range }));
    const order1 = vi.fn(() => ({ order: order2 }));
    const lte = vi.fn(() => ({ order: order1 }));
    const gte = vi.fn(() => ({ lte, order: order1 }));
    const eq = vi.fn(() => ({ gte, lte, order: order1 }));
    const select = vi.fn(() => ({ eq, gte, lte, order: order1 }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never, {
      limit: 5,
      action: 'tenant_status_change',
      fromIso: '2026-12-17T00:00:00.000Z',
      toIso: '2026-12-18T23:59:59.999Z',
      page: 2,
    });
    expect(result).toEqual({ ok: true, entries: [], page: 2, hasNext: false });
    expect(eq).toHaveBeenCalledWith('action', 'tenant_status_change');
    expect(gte).toHaveBeenCalledWith('created_at', '2026-12-17T00:00:00.000Z');
    expect(lte).toHaveBeenCalledWith('created_at', '2026-12-18T23:59:59.999Z');
    expect(range).toHaveBeenCalledWith(5, 10);
  });

  it('ignores invalid date bounds passed directly to the reader', async () => {
    const range = vi.fn(async () => ({ data: [], error: null }));
    const order2 = vi.fn(() => ({ range }));
    const order1 = vi.fn(() => ({ order: order2 }));
    const gte = vi.fn(() => ({ order: order1 }));
    const lte = vi.fn(() => ({ order: order1 }));
    const select = vi.fn(() => ({ gte, lte, order: order1 }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never, {
      fromIso: 'not-a-date',
      toIso: 'also-bad',
    });
    expect(result.ok).toBe(true);
    expect(gte).not.toHaveBeenCalled();
    expect(lte).not.toHaveBeenCalled();
  });

  it('returns the database error message', async () => {
    const range = vi.fn(async () => ({ data: null, error: { message: 'boom' } }));
    const order2 = vi.fn(() => ({ range }));
    const order1 = vi.fn(() => ({ order: order2 }));
    const select = vi.fn(() => ({ order: order1 }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never);
    expect(result).toEqual({ ok: false, error: 'boom' });
  });

  it('validates resource type filters and includes them in the export link', () => {
    expect(isAuditResourceFilter('platform_web_maintenance')).toBe(true);
    expect(isAuditResourceFilter('DROP TABLE')).toBe(false);
    expect(isAuditResourceFilter('')).toBe(false);
    expect(
      platformAuditExportHref({
        action: 'tenant_status_change',
        resourceType: 'tenants',
        from: '2026-12-17',
        to: '2026-12-18',
      }),
    ).toBe(
      '/api/platform/audit-logs/export?action=tenant_status_change&resource_type=tenants&from=2026-12-17&to=2026-12-18',
    );
  });

  it('validates actor id filters and carries them into the export link', () => {
    expect(isAuditActorFilter(ACTOR)).toBe(true);
    expect(isAuditActorFilter('not-a-uuid')).toBe(false);
    expect(isAuditActorFilter('')).toBe(false);
    expect(
      platformAuditExportHref({
        action: 'tenant_status_change',
        actorId: ACTOR,
        resourceType: 'tenants',
        from: '2026-12-17',
        to: '2026-12-18',
      }),
    ).toBe(
      `/api/platform/audit-logs/export?action=tenant_status_change&resource_type=tenants&actor_user_id=${ACTOR}&from=2026-12-17&to=2026-12-18`,
    );
  });

  it('applies a valid actor filter and ignores a malformed one', async () => {
    const range = vi.fn(async () => ({ data: [], error: null }));
    const order2 = vi.fn(() => ({ range }));
    const order1 = vi.fn(() => ({ order: order2 }));
    const eq = vi.fn(() => ({ eq, order: order1 }));
    const select = vi.fn(() => ({ eq, order: order1 }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never, {
      actorId: ACTOR,
      limit: 5,
    });
    expect(result.ok).toBe(true);
    expect(eq).toHaveBeenCalledWith('actor_user_id', ACTOR);

    eq.mockClear();
    await readPlatformAuditLog({ from } as never, { actorId: 'not-a-uuid', limit: 5 });
    expect(eq).not.toHaveBeenCalledWith('actor_user_id', 'not-a-uuid');
  });

  it('resolves actor names from tenant-scoped profiles and degrades on errors', async () => {
    const inFn = vi.fn(async () => ({
      data: [{ user_id: ACTOR, full_name: 'Dr. Ada Lovelace' }],
      error: null,
    }));
    const select = vi.fn(() => ({ in: inFn }));
    const from = vi.fn(() => ({ select }));
    const names = await resolvePlatformAuditActorNames({ from } as never, [ACTOR, 'bad-id']);
    expect(names).toEqual({ [ACTOR]: 'Dr. Ada Lovelace' });
    expect(inFn).toHaveBeenCalledWith('user_id', [ACTOR]);

    const badIn = vi.fn(async () => ({ data: null, error: { message: 'boom' } }));
    const badFrom = vi.fn(() => ({ select: vi.fn(() => ({ in: badIn })) }));
    expect(await resolvePlatformAuditActorNames({ from: badFrom } as never, [ACTOR])).toEqual({});
  });

  it('computes UTC date-only preset ranges inclusive of today', () => {
    expect(auditPresetDateRange('last7', new Date('2026-12-21T12:00:00.000Z'))).toEqual({
      from: '2026-12-15',
      to: '2026-12-21',
    });
    expect(auditPresetDateRange('last30', new Date('2026-12-21T12:00:00.000Z'))).toEqual({
      from: '2026-11-22',
      to: '2026-12-21',
    });
  });

  it('handles month, leap-year and year boundaries in preset ranges', () => {
    expect(auditPresetDateRange('last30', new Date('2026-03-01T00:00:00.000Z'))).toEqual({
      from: '2026-01-31',
      to: '2026-03-01',
    });
    expect(auditPresetDateRange('last30', new Date('2024-03-01T10:30:00.000Z'))).toEqual({
      from: '2024-02-01',
      to: '2024-03-01',
    });
    expect(auditPresetDateRange('last7', new Date('2026-01-02T23:59:59.999Z'))).toEqual({
      from: '2025-12-27',
      to: '2026-01-02',
    });
  });

  it('uses the UTC calendar day regardless of time of day', () => {
    expect(auditPresetDateRange('last7', new Date('2026-12-21T00:00:00.000Z'))).toEqual({
      from: '2026-12-15',
      to: '2026-12-21',
    });
    expect(auditPresetDateRange('last7', new Date('2026-12-21T23:59:59.999Z'))).toEqual({
      from: '2026-12-15',
      to: '2026-12-21',
    });
  });

  it('exposes stable preset labels and ids', () => {
    expect(AUDIT_DATE_PRESETS.map((preset) => preset.id)).toEqual(['last7', 'last30']);
    expect(AUDIT_DATE_PRESETS.map((preset) => preset.label)).toEqual([
      'Last 7 days',
      'Last 30 days',
    ]);
  });

  it('applies action and resource filters together', async () => {
    const range = vi.fn(async () => ({ data: [], error: null }));
    const order2 = vi.fn(() => ({ range }));
    const order1 = vi.fn(() => ({ order: order2 }));
    const eq = vi.fn(() => ({ eq, gte: vi.fn(), lte: vi.fn(), order: order1 }));
    const select = vi.fn(() => ({ eq, order: order1 }));
    const from = vi.fn(() => ({ select }));
    const result = await readPlatformAuditLog({ from } as never, {
      action: 'tenant_status_change',
      resourceType: 'tenants',
      limit: 5,
    });
    expect(result.ok).toBe(true);
    expect(eq).toHaveBeenCalledWith('action', 'tenant_status_change');
    expect(eq).toHaveBeenCalledWith('resource_type', 'tenants');
  });
});
