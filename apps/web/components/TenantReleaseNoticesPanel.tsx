import {
  formatTenantReleaseSummary,
  type TenantReleaseNotices,
} from '@/lib/platform/tenant-release-notice';

const SEVERITY_LABEL: Record<TenantReleaseNotices['announcements'][number]['severity'], string> = {
  info: 'Info',
  warning: 'Warning',
  critical: 'Critical',
};

const SEVERITY_CLASS: Record<TenantReleaseNotices['announcements'][number]['severity'], string> = {
  info: 'border-sky-300 bg-sky-50 text-sky-900',
  warning: 'border-amber-300 bg-amber-50 text-amber-900',
  critical: 'border-red-300 bg-red-50 text-red-900',
};

/**
 * Read-only platform updates card for tenant admins: the running release
 * summary plus live platform announcements. No actions or inputs.
 */
export default function TenantReleaseNoticesPanel({
  notices,
}: {
  notices: TenantReleaseNotices;
}) {
  const summary = formatTenantReleaseSummary(notices.release);
  return (
    <section
      aria-labelledby="tenant-release-notices-title"
      className="rounded-2xl border border-border bg-surface-solid p-5 mb-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="tenant-release-notices-title" className="text-base font-semibold">
          Platform updates
        </h2>
        <p className="text-xs text-text-muted" data-testid="tenant-release-summary">
          {summary}
        </p>
      </div>
      <p className="text-xs text-text-muted mt-1">
        Read-only notices published by the platform team. New releases and announcements appear
        here automatically after deployment.
      </p>
      {!notices.announcementsAvailable ? (
        <p className="text-sm text-text-muted mt-3">Platform notices could not be loaded right now.</p>
      ) : notices.announcements.length === 0 ? (
        <p className="text-sm text-text-muted mt-3">No active platform notices right now.</p>
      ) : (
        <ul className="mt-3 space-y-2" aria-label="Active platform notices">
          {notices.announcements.map((notice) => (
            <li
              key={notice.id}
              role={notice.severity === 'critical' ? 'alert' : 'status'}
              className={`rounded-xl border px-3 py-2 text-sm ${SEVERITY_CLASS[notice.severity]}`}
            >
              <span className="font-semibold mr-2">{notice.title}</span>
              <span className="text-[11px] uppercase tracking-wide mr-2">
                {SEVERITY_LABEL[notice.severity]}
              </span>
              <span>{notice.body}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
