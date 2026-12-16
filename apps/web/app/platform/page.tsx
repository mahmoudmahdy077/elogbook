import { createServiceRoleClient } from '@/lib/supabase/admin';
import TenantCreateForm from './TenantCreateForm';
import PlatformMobilePanel from './PlatformMobilePanel';
import PlatformMaintenancePanel, { type PlatformMaintenanceConfig } from './PlatformMaintenancePanel';
import PlatformAnnouncementsPanel, { type PlatformAnnouncementItem } from './PlatformAnnouncementsPanel';
import PlatformReleasePanel from './PlatformReleasePanel';
import { parsePlatformMobileConfig, type PlatformMobileConfig } from '@elogbook/shared';
import { readPlatformWebMaintenance } from '@/lib/maintenance/platform-web-maintenance';
import { readPlatformWebAnnouncements } from '@/lib/announcements/platform-web-announcements';
import { readReleaseInfo } from '@/lib/platform/release-info';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Platform tenant overview (T17, read-only). Metadata management only:
 * listing tenants here grants no clinical access (separate expiring
 * grants per section 4.1). Lifecycle actions (suspend/archive) are T18.
 */
export default async function PlatformHomePage() {
  let tenants: {
    id: string;
    name: string;
    slug: string;
    tenant_type: string;
    status?: string | null;
    created_at: string;
  }[] = [];
  let error: string | null = null;
  let mobileConfig: PlatformMobileConfig | null = null;
  let maintenanceConfig: PlatformMaintenanceConfig | null = null;
  let announcements: PlatformAnnouncementItem[] = [];
  try {
    const adminClient = createServiceRoleClient();
    const { data, error: queryError } = await adminClient
      .from('tenants')
      .select('id, name, slug, tenant_type, status, created_at')
      .order('created_at', { ascending: false })
      .limit(100);
    if (queryError) error = 'Could not load tenants.';
    else tenants = data ?? [];

    const { data: mobileRow } = await adminClient
      .from('platform_mobile_config')
      .select('*')
      .eq('id', true)
      .maybeSingle();
    mobileConfig = parsePlatformMobileConfig(mobileRow);

    const maintenanceResult = await readPlatformWebMaintenance(adminClient);
    if (maintenanceResult.ok) {
      maintenanceConfig = maintenanceResult.record.state;
    }

    const announcementsResult = await readPlatformWebAnnouncements(adminClient);
    if (announcementsResult.ok) {
      announcements = announcementsResult.announcements.map((a) => ({
        id: a.id,
        title: a.title,
        body: a.body,
        severity: a.severity,
        active: a.active,
        startsAt: a.startsAt,
        expiresAt: a.expiresAt,
        revision: a.revision,
      }));
    }
  } catch {
    error = 'Could not load tenants.';
  }

  const suspended = tenants.filter((t) => t.status === 'suspended').length;

  return (
    <div className="pf-page">
      <div className="pf-head">
        <div>
          <h1>Tenants</h1>
          <p>
            {tenants.length} {tenants.length === 1 ? 'tenant' : 'tenants'} on this installation.
            Opening a tenant here manages its metadata only; clinical records stay behind its own access rules.
          </p>
        </div>
        <div className="pf-head__meta" aria-label="Tenant counts">
          <span>{tenants.length} tenant{tenants.length === 1 ? '' : 's'}</span>
          <span>{suspended} suspended</span>
        </div>
      </div>

      {error && <p className="pf-notice pf-notice--error" role="alert">{error}</p>}

      <section className="pf-sheet" aria-labelledby="pf-tenants-title">
        <div className="pf-panel-head">
          <h2 id="pf-tenants-title">All tenants</h2>
          <p>Newest first. Status decides whether the tenant can operate in the product.</p>
        </div>
        <div className="pf-table-wrap">
          <table className="pf-table pf-table--tenants">
            <caption className="sr-only">Tenants on this installation</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Slug</th>
                <th scope="col">Type</th>
                <th scope="col">Status</th>
                <th scope="col">Created</th>
              </tr>
            </thead>
            <tbody>
              {tenants.map((t) => (
                <tr key={t.id}>
                  <td data-label="Name">
                    <span className="pf-name">{t.name}</span>
                  </td>
                  <td data-label="Slug" className="pf-cell-muted pf-cell-code">{t.slug}</td>
                  <td data-label="Type" className="pf-cell-muted">{t.tenant_type}</td>
                  <td data-label="Status">
                    <span className={`pf-chip pf-chip--${t.status === 'active' || !t.status ? 'active' : t.status === 'suspended' ? 'suspended' : 'archived'}`}>
                      {t.status ?? 'active'}
                    </span>
                  </td>
                  <td data-label="Created" className="pf-cell-muted pf-cell-date">
                    {new Date(t.created_at).toLocaleDateString()}
                  </td>
                </tr>
              ))}
              {tenants.length === 0 && !error && (
                <tr>
                  <td colSpan={5}>
                    <div className="pf-empty">
                      <p className="pf-empty__title">No tenants yet</p>
                      <p className="pf-empty__body">Create the first tenant below.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <TenantCreateForm />

      <PlatformAnnouncementsPanel initialAnnouncements={announcements} />
      <PlatformMaintenancePanel initialConfig={maintenanceConfig} />

      <PlatformMobilePanel initialConfig={mobileConfig} />

      <PlatformReleasePanel info={readReleaseInfo()} />
    </div>
  );
}
