import { getAuthContext } from '@/lib/supabase/auth';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import ErrorDisplay from '@/components/ErrorDisplay';
import TenantPagesPanel, { type TenantPageRow } from '@/components/TenantPagesPanel';

const TENANT_ROLES = ['director', 'institution_admin', 'admin'];

export default async function TenantPagesAdminPage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: tenantSlug } = await params;
  const auth = await getAuthContext();
  if (auth.tenant.slug !== tenantSlug) redirect('/login');
  if (!TENANT_ROLES.includes(auth.profile.role)) {
    redirect(`/${tenantSlug}/dashboard`);
  }

  const adminClient = createServiceRoleClient();
  const { data, error } = await adminClient
    .from('site_pages')
    .select('id, slug, locale, published_revision_id, created_at, updated_at')
    .eq('scope', 'tenant')
    .eq('tenant_id', auth.profile.tenant_id)
    .order('slug', { ascending: true });

  if (error) {
    return <ErrorDisplay message="Could not load public pages." />;
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Public Pages</h1>
          <p className="mt-1 text-sm text-text-muted">
            Pages authored for {tenantSlug}. Saving creates a draft; publishing moves the published pointer.
          </p>
        </div>
        <Link href={`/${tenantSlug}/admin`} className="text-sm text-fg-primary hover:underline">
          ← Back to Admin
        </Link>
      </div>

      <TenantPagesPanel tenantSlug={tenantSlug} initialPages={(data ?? []) as TenantPageRow[]} />
    </div>
  );
}
