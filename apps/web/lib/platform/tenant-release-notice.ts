/**
 * Tenant-facing platform update notices: a read-only summary of the running
 * release plus any active platform announcements. Only allowlisted release
 * fields are exposed to tenant admins (no environment, branch, deployment id
 * or operator data).
 */
import {
  selectLiveAnnouncementsFromRpc,
  type LiveWebAnnouncement,
} from '@/lib/announcements/web-announcements';
import type { ReleaseInfo } from '@/lib/platform/release-info';

export interface TenantReleaseSummary {
  version: string | null;
  commitShort: string | null;
  builtAt: string | null;
}

export interface TenantReleaseNotices {
  release: TenantReleaseSummary;
  announcements: LiveWebAnnouncement[];
  announcementsAvailable: boolean;
}

export function buildTenantReleaseNotices(
  info: ReleaseInfo,
  announcementRows: unknown,
  now: Date = new Date(),
): TenantReleaseNotices {
  const announcementsAvailable = Array.isArray(announcementRows);
  return {
    release: {
      version: info.version,
      commitShort: info.commitShort,
      builtAt: info.builtAt,
    },
    announcements: announcementsAvailable
      ? selectLiveAnnouncementsFromRpc(announcementRows, now)
      : [],
    announcementsAvailable,
  };
}

/** Short human-readable line for the tenant admin panel. */
export function formatTenantReleaseSummary(release: TenantReleaseSummary): string {
  const parts: string[] = [];
  if (release.version) parts.push(`Version ${release.version}`);
  if (release.commitShort) parts.push(`Build ${release.commitShort}`);
  if (release.builtAt) {
    const parsed = new Date(release.builtAt);
    if (Number.isFinite(parsed.getTime())) {
      const stamp = parsed.toISOString().slice(0, 16).replace('T', ' ');
      parts.push(`Built ${stamp} UTC`);
    }
  }
  if (parts.length === 0) return 'Release details not reported by this deployment.';
  return parts.join(' · ');
}
