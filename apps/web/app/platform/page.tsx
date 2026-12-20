import { createServiceRoleClient } from '@/lib/supabase/admin';
import TenantCreateForm from './TenantCreateForm';
import PlatformTenantsTable, { type PlatformTenantRow } from './PlatformTenantsTable';
import PlatformMobilePanel from './PlatformMobilePanel';
import PlatformMaintenancePanel, { type PlatformMaintenanceConfig } from './PlatformMaintenancePanel';
import PlatformAnnouncementsPanel, { type PlatformAnnouncementItem } from './PlatformAnnouncementsPanel';
import PlatformReleasePanel from './PlatformReleasePanel';
import PlatformFeatureFlagsPanel from './PlatformFeatureFlagsPanel';
import { platformFeatureFlagItems, readPlatformWebFeatureFlags } from '@/lib/platform/web-feature-flags';
import { defaultTenantModules } from '@/lib/tenant/modules';
import PlatformOperatorsPanel from './PlatformOperatorsPanel';
import PlatformAuditLogPanel from './PlatformAuditLogPanel';
import PlatformUsersPanel from './PlatformUsersPanel';
import { readPlatformOperators, type PlatformOperatorItem } from '@/lib/platform/operator-registry';
import {
  readPlatformAuditLog,
  resolvePlatformAuditActorNames,
  type PlatformAuditEntry,
} from '@/lib/platform/audit-log';
import { readPlatformUsers, type PlatformUserItem } from '@/lib/platform/user-directory';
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
  let tenants: PlatformTenantRow[] = [];
  let error: string | null = null;
  let mobileConfig: PlatformMobileConfig | null = null;
  let maintenanceConfig: PlatformMaintenanceConfig | null = null;
  let announcements: PlatformAnnouncementItem[] = [];
  let operators: PlatformOperatorItem[] = [];
  let auditEntries: PlatformAuditEntry[] = [];
  let auditActorNames: Record<string, string> = {};
  let auditError: string | null = null;
  let auditHasNext = false;
  let users: PlatformUserItem[] = [];
  let usersError: string | null = null;
  let featureFlags = platformFeatureFlagItems(defaultTenantModules());
  try {
    const adminClient = createServiceRoleClient();
    const { data, error: queryError } = await adminClient
      .from('tenants')
      .select('id, name, slug, tenant_type, status, status_reason, created_at, updated_at')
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
        tenantId: a.tenantId,
      }));
    }

    const operatorsResult = await readPlatformOperators(adminClient);
    if (operatorsResult.ok) {
      operators = operatorsResult.operators;
    }

    const auditResult = await readPlatformAuditLog(adminClient, { limit: 25 });
    if (auditResult.ok) {
      auditEntries = auditResult.entries;
      auditHasNext = auditResult.hasNext;
      auditActorNames = await resolvePlatformAuditActorNames(
        adminClient,
        auditEntries.map((entry) => entry.actorId),
      );
    } else {
      auditError = 'Could not load the audit trail.';
    }

    const usersResult = await readPlatformUsers(adminClient, { limit: 100 });
    if (usersResult.ok) {
      users = usersResult.users;
    } else {
      usersError = 'Could not load the user directory.';
    }

    const flagsResult = await readPlatformWebFeatureFlags(adminClient);
    if (flagsResult.ok) {
      featureFlags = platformFeatureFlagItems(flagsResult.flags);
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
          <a className="pf-inline-link" href="/platform/pages">
            Public pages
          </a>
          <a className="pf-inline-link" href="/platform/plans">
            Plans
          </a>
        </div>
      </div>

      {error && <p className="pf-notice pf-notice--error" role="alert">{error}</p>}

      <PlatformTenantsTable initialTenants={tenants} loadError={!!error} />

      <TenantCreateForm />

      <PlatformAnnouncementsPanel
        initialAnnouncements={announcements}
        tenants={tenants.map(({ id, name, slug }) => ({ id, name, slug }))}
      />
      <PlatformMaintenancePanel initialConfig={maintenanceConfig} />

      <PlatformFeatureFlagsPanel initialFlags={featureFlags} />

      <PlatformMobilePanel initialConfig={mobileConfig} />

      <PlatformOperatorsPanel initialOperators={operators} />

      <PlatformUsersPanel initialUsers={users} initialError={usersError} />

      <PlatformAuditLogPanel
        initialEntries={auditEntries}
        actorNames={auditActorNames}
        initialError={auditError}
        initialHasNext={auditHasNext}
      />

      <PlatformReleasePanel info={readReleaseInfo()} />
    </div>
  );
}
