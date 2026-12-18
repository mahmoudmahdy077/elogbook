import { describe, it, expect } from 'vitest';
import {
  buildTenantReleaseNotices,
  formatTenantReleaseSummary,
} from '../tenant-release-notice';
import type { ReleaseInfo } from '../release-info';

const NOW = new Date('2026-12-18T19:00:00.000Z');

const INFO: ReleaseInfo = {
  environment: 'production',
  version: '1.4.0',
  commitSha: 'e31b76ba7a9a4cc0c7fd2e0a0b04452eebaf14fa',
  commitShort: 'e31b76b',
  branch: 'main',
  commitMessage: 'Merge pull request #123',
  deploymentId: 'dpl_secret_id',
  deploymentUrl: 'https://elogbook-web.vercel.app',
  region: 'iad1',
  builtAt: '2026-12-18T16:26:00.000Z',
};

describe('tenant release notices', () => {
  it('exposes only the allowlisted summary fields to tenants', () => {
    const notices = buildTenantReleaseNotices(INFO, [], NOW);
    expect(notices.release).toEqual({
      version: '1.4.0',
      commitShort: 'e31b76b',
      builtAt: '2026-12-18T16:26:00.000Z',
    });
    expect(Object.keys(notices.release).sort()).toEqual(['builtAt', 'commitShort', 'version']);
    expect(JSON.stringify(notices.release)).not.toContain('dpl_secret_id');
    expect(JSON.stringify(notices.release)).not.toContain('production');
  });

  it('keeps live RPC announcements and orders by severity', () => {
    const notices = buildTenantReleaseNotices(
      INFO,
      [
        { id: 'a', title: 'Info', body: 'b', severity: 'info', starts_at: '2026-12-01T00:00:00.000Z', expires_at: null },
        { id: 'b', title: 'Critical', body: 'c', severity: 'critical', starts_at: '2026-12-01T00:00:00.000Z', expires_at: null },
        { id: 'c', title: 'Old', body: 'o', severity: 'info', starts_at: '2026-12-01T00:00:00.000Z', expires_at: '2026-12-02T00:00:00.000Z' },
      ],
      NOW,
    );
    expect(notices.announcementsAvailable).toBe(true);
    expect(notices.announcements.map((a) => a.id)).toEqual(['b', 'a']);
  });

  it('marks announcements unavailable when the rows are null or malformed', () => {
    expect(buildTenantReleaseNotices(INFO, null, NOW).announcementsAvailable).toBe(false);
    expect(buildTenantReleaseNotices(INFO, null, NOW).announcements).toEqual([]);
    expect(buildTenantReleaseNotices(INFO, { data: [] }, NOW).announcementsAvailable).toBe(false);
    expect(buildTenantReleaseNotices(INFO, [], NOW).announcementsAvailable).toBe(true);
  });

  it('formats a read-only summary and falls back honestly when fields are missing', () => {
    expect(
      formatTenantReleaseSummary({ version: '1.4.0', commitShort: 'e31b76b', builtAt: INFO.builtAt }),
    ).toBe('Version 1.4.0 · Build e31b76b · Built 2026-12-18 16:26 UTC');
    expect(formatTenantReleaseSummary({ version: null, commitShort: 'abc1234', builtAt: null })).toBe(
      'Build abc1234',
    );
    expect(formatTenantReleaseSummary({ version: null, commitShort: null, builtAt: null })).toBe(
      'Release details not reported by this deployment.',
    );
    expect(
      formatTenantReleaseSummary({ version: '1.0.0', commitShort: null, builtAt: 'not-a-date' }),
    ).toBe('Version 1.0.0');
  });
});
