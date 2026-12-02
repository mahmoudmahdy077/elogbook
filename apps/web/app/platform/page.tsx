import { createServiceRoleClient } from '@/lib/supabase/admin';
import TenantCreateForm from './TenantCreateForm';
import PlatformMobilePanel from './PlatformMobilePanel';
import { parsePlatformMobileConfig, type PlatformMobileConfig } from '@elogbook/shared';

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
  } catch {
    error = 'Could not load tenants.';
  }

  return (
    <div className="ap-screen ap-screen--wide">
      <div className="ap-head">
        <div>
          <h1>Tenants</h1>
          <p>
            {tenants.length} {tenants.length === 1 ? 'tenant' : 'tenants'} on this installation.
            Opening a tenant here manages its metadata only; clinical records stay behind its own access rules.
          </p>
        </div>
      </div>

      {error && <p className="ap-notice ap-notice--error" role="alert">{error}</p>}

      <section className="ap-panel" aria-labelledby="ap-tenants-title">
        <div className="ap-panel-head">
          <h2 id="ap-tenants-title">All tenants</h2>
          <p>Newest first. Status decides whether the tenant can operate in the product.</p>
        </div>
        <div className="ap-table-wrap">
          <table className="ap-table ap-table--tenants">
            <caption className="ap-visually-hidden">Tenants on this installation</caption>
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
                    <span className="ap-name">{t.name}</span>
                  </td>
                  <td data-label="Slug" className="ap-cell-muted ap-cell-code">{t.slug}</td>
                  <td data-label="Type" className="ap-cell-muted">{t.tenant_type}</td>
                  <td data-label="Status">
                    <span className={`ap-chip ap-chip--${t.status && t.status !== 'active' ? 'suspended' : 'active'}`}>
                      {t.status ?? 'active'}
                    </span>
                  </td>
                  <td data-label="Created" className="ap-cell-muted ap-cell-date">
                    {new Date(t.created_at).toLocaleDateString()}
                  </td>
                </tr>
              ))}
              {tenants.length === 0 && !error && (
                <tr>
                  <td colSpan={5}>
                    <div className="ap-empty">
                      <p className="ap-empty__title">No tenants yet</p>
                      <p className="ap-empty__body">Create the first tenant below.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <TenantCreateForm />

      <section className="ap-section">
        <PlatformMobilePanel initialConfig={mobileConfig} />
      </section>
    </div>
  );
}
