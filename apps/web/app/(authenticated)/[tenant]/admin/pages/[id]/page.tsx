import { getAuthContext } from '@/lib/supabase/auth';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import TenantPageEditor from '@/components/TenantPageEditor';
import { pageStatusLabel } from '@/lib/tenant/site-pages';

const TENANT_ROLES = ['director', 'institution_admin', 'admin'];

export default async function TenantPageEditorPage({
  params,
}: {
  params: Promise<{ tenant: string; id: string }>;
}) {
  const { tenant: tenantSlug, id } = await params;
  const auth = await getAuthContext();
  if (auth.tenant.slug !== tenantSlug) redirect('/login');
  if (!TENANT_ROLES.includes(auth.profile.role)) {
    redirect(`/${tenantSlug}/dashboard`);
  }

  const adminClient = createServiceRoleClient();
  const { data: page } = await adminClient
    .from('site_pages')
    .select('id, slug, locale, published_revision_id')
    .eq('id', id)
    .eq('scope', 'tenant')
    .eq('tenant_id', auth.profile.tenant_id)
    .maybeSingle();

  const row = page as {
    id: string;
    slug: string;
    locale: string;
    published_revision_id: string | null;
  } | null;
  if (!row) notFound();

  const { data: revisions, error: revisionsError } = await adminClient
    .from('site_page_revisions')
    .select('id, status, created_at')
    .eq('page_id', id)
    .order('created_at', { ascending: false })
    .limit(50);

  return (
    <div>
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Public page: {row.slug}</h1>
          <p className="mt-1 text-sm text-text-muted">
            Locale {row.locale} · {pageStatusLabel(row)}. Only published revisions are intended for public rendering.
          </p>
        </div>
        <Link href={`/${tenantSlug}/admin/pages`} className="text-sm text-fg-primary hover:underline">
          ← All pages
        </Link>
      </div>
      <TenantPageEditor
        tenantSlug={tenantSlug}
        pageId={id}
        pageSlug={row.slug}
        revisions={(revisions ?? []) as { id: string; status: string; created_at: string }[]}
        publishedId={row.published_revision_id}
        revisionsError={revisionsError ? 'Could not load revisions.' : null}
      />
    </div>
  );
}
