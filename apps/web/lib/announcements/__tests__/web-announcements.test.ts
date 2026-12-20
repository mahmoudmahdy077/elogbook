import { describe, it, expect } from 'vitest';
import {
  parseAnnouncementInput,
  parseWebAnnouncementRow,
  selectLiveAnnouncements,
  selectLiveAnnouncementsFromRpc,
} from '../web-announcements';

const NOW = new Date('2026-12-15T10:00:00.000Z');
const FUTURE = '2099-12-31T23:59:59.000Z';
const PAST = '2020-01-01T00:00:00.000Z';

describe('parseAnnouncementInput', () => {
  it('accepts a trimmed announcement with defaults', () => {
    const res = parseAnnouncementInput(
      { title: '  Maintenance Sunday  ', body: '  Brief downtime at 02:00.  ' },
      NOW,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toEqual({
        id: null,
        title: 'Maintenance Sunday',
        body: 'Brief downtime at 02:00.',
        severity: 'info',
        active: true,
        startsAt: null,
        expiresAt: null,
        tenantId: null,
      });
    }
  });

  it('rejects empty or overlong title/body', () => {
    expect(parseAnnouncementInput({ title: '   ', body: 'x' }, NOW).ok).toBe(false);
    expect(parseAnnouncementInput({ title: 'x'.repeat(121), body: 'x' }, NOW).ok).toBe(false);
    expect(parseAnnouncementInput({ title: 'x', body: '  ' }, NOW).ok).toBe(false);
    expect(parseAnnouncementInput({ title: 'x', body: 'x'.repeat(1001) }, NOW).ok).toBe(false);
  });

  it('rejects unknown severity and bad id', () => {
    expect(parseAnnouncementInput({ title: 'x', body: 'y', severity: 'panic' }, NOW).ok).toBe(false);
    expect(parseAnnouncementInput({ id: 'not-a-uuid', title: 'x', body: 'y' }, NOW).ok).toBe(false);
    const ok = parseAnnouncementInput(
      { id: '11111111-1111-1111-1111-111111111111', title: 'x', body: 'y', severity: 'warning' },
      NOW,
    );
    expect(ok.ok).toBe(true);
  });

  it('accepts an optional tenant target and rejects malformed tenant ids', () => {
    const all = parseAnnouncementInput({ title: 'x', body: 'y', tenant_id: null }, NOW);
    expect(all.ok).toBe(true);
    if (all.ok) expect(all.value.tenantId).toBeNull();

    const tenantId = '22222222-2222-4222-8222-222222222222';
    const targeted = parseAnnouncementInput(
      { title: 'x', body: 'y', tenant_id: tenantId },
      NOW,
    );
    expect(targeted.ok).toBe(true);
    if (targeted.ok) expect(targeted.value.tenantId).toBe(tenantId);

    expect(parseAnnouncementInput({ title: 'x', body: 'y', tenant_id: 'nope' }, NOW).ok).toBe(false);
    expect(parseAnnouncementInput({ title: 'x', body: 'y', tenant_id: 42 }, NOW).ok).toBe(false);
  });

  it('requires future expiry for active announcements and expiry after start', () => {
    expect(
      parseAnnouncementInput({ title: 'x', body: 'y', expires_at: PAST, active: true }, NOW).ok,
    ).toBe(false);
    expect(
      parseAnnouncementInput({ title: 'x', body: 'y', expires_at: PAST, active: false }, NOW).ok,
    ).toBe(true);
    expect(
      parseAnnouncementInput(
        { title: 'x', body: 'y', starts_at: FUTURE, expires_at: '2099-01-01T00:00:00.000Z' },
        NOW,
      ).ok,
    ).toBe(false);
  });
});

describe('selectLiveAnnouncements', () => {
  const rows = [
    { id: 'a', title: 'Info', body: 'b1', severity: 'info', active: true, starts_at: PAST, expires_at: null },
    { id: 'b', title: 'Critical', body: 'b2', severity: 'critical', active: true, starts_at: PAST, expires_at: FUTURE },
    { id: 'c', title: 'Expired', body: 'b3', severity: 'critical', active: true, starts_at: PAST, expires_at: PAST },
    { id: 'd', title: 'Inactive', body: 'b4', severity: 'warning', active: false, starts_at: PAST, expires_at: null },
    { id: 'e', title: 'Future', body: 'b5', severity: 'warning', active: true, starts_at: FUTURE, expires_at: null },
    { id: 'f', title: 'Warning', body: 'b6', severity: 'warning', active: true, starts_at: PAST, expires_at: null },
  ];

  it('returns only live rows ordered by severity', () => {
    const live = selectLiveAnnouncements(rows, NOW);
    expect(live.map((a) => a.id)).toEqual(['b', 'f', 'a']);
  });

  it('caps at five announcements and tolerates malformed rows', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: `id-${i}`,
      title: `T${i}`,
      body: 'B',
      severity: i % 2 ? 'warning' : 'info',
      active: true,
      starts_at: PAST,
      expires_at: FUTURE,
    }));
    const live = selectLiveAnnouncements([null, 42, { bad: true }, ...many], NOW);
    expect(live).toHaveLength(5);
    expect(live.slice(0, 4).every((a) => a.severity === 'warning')).toBe(true);
    expect(live[4].severity).toBe('info');
  });

  it('renders RPC-shaped live rows that omit active, keeping only live ones', () => {
    const rpcRows = [
      { id: 'live', title: 'Live', body: 'Up', severity: 'warning', starts_at: PAST, expires_at: null, tenant_id: '22222222-2222-4222-8222-222222222222' },
      { id: 'future', title: 'Future', body: 'Later', severity: 'info', starts_at: FUTURE, expires_at: null },
      { id: 'expired', title: 'Old', body: 'Past', severity: 'info', starts_at: PAST, expires_at: PAST },
      { id: 'bad', title: '', body: 'bad', severity: 'info' },
      null,
    ];
    const live = selectLiveAnnouncementsFromRpc(rpcRows, NOW);
    expect(live).toEqual([{ id: 'live', title: 'Live', body: 'Up', severity: 'warning' }]);
    expect(selectLiveAnnouncementsFromRpc(null, NOW)).toEqual([]);
    expect(selectLiveAnnouncementsFromRpc({ nope: true }, NOW)).toEqual([]);
  });
});

describe('parseWebAnnouncementRow tenant targeting', () => {
  it('reads tenant_id into tenantId and defaults missing targets to null', () => {
    const tenantId = '22222222-2222-4222-8222-222222222222';
    const base = {
      id: 'a',
      title: 'T',
      body: 'B',
      severity: 'info',
      active: true,
      starts_at: PAST,
      expires_at: null,
      revision: 1,
    };
    expect(parseWebAnnouncementRow({ ...base, tenant_id: tenantId })?.tenantId).toBe(tenantId);
    expect(parseWebAnnouncementRow({ ...base, tenant_id: null })?.tenantId).toBeNull();
    expect(parseWebAnnouncementRow(base)?.tenantId).toBeNull();
    expect(parseWebAnnouncementRow({ ...base, tenant_id: 'bad' })?.tenantId).toBeNull();
  });
});
