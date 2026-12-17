import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import SitePageRenderer from '@/components/SitePageRenderer';
import { resolveTenantPublicPage } from '@/lib/tenant/public-page';

export const dynamic = 'force-dynamic';
export const revalidate = 300;

/**
 * Public tenant page renderer (S5-L9). Serves the published revision only for
 * an active tenant; drafts, invalid content and other tenants' pages are 404.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenant: string; slug: string }>;
}): Promise<Metadata> {
  const { tenant, slug } = await params;
  return { title: `E-Logbook — ${tenant}/${slug}` };
}

export default async function TenantPublicPage({
  params,
}: {
  params: Promise<{ tenant: string; slug: string }>;
}) {
  const { tenant, slug } = await params;
  const resolved = await resolveTenantPublicPage(createServiceRoleClient(), tenant, slug);
  if (!resolved.ok) notFound();

  return (
    <main className="min-h-dvh bg-backdrop py-8">
      <SitePageRenderer blocks={resolved.blocks} />
    </main>
  );
}
