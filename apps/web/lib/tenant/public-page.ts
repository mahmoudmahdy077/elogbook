/**
 * S5-L9: public renderer for tenant-scoped editorial pages.
 *
 * Tenant pages are authored in the admin UI (S5-L8) and published by moving
 * a pointer. This module resolves a public URL (/p/<tenant>/<slug>) to the
 * PUBLISHED revision only, scoped hard to an active tenant, and re-validates
 * the stored content before rendering. Drafts and other tenants' pages are
 * indistinguishable from missing (not found).
 */
import { validatePageContent } from '@/lib/site-content';

export const TENANT_PUBLIC_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface PublicContentBlock {
  type: string;
  [key: string]: unknown;
}

export interface ResolvedTenantPage {
  ok: true;
  tenantName: string;
  slug: string;
  locale: string;
  blocks: PublicContentBlock[];
}

export interface TenantPageNotFound {
  ok: false;
}

export type ResolvedTenantPublicPage = ResolvedTenantPage | TenantPageNotFound;

interface TenantPageRow {
  slug: string;
  locale: string;
  published_revision_id: string | null;
}

/**
 * Pick the published page row to serve. A page row without a published
 * pointer is draft-only and never rendered. When the same slug exists in
 * several locales (the schema allows it), prefer English and otherwise sort
 * deterministically so the public URL does not flip between requests.
 */
export function chooseTenantPublishedPage<T extends TenantPageRow>(rows: T[]): T | null {
  const published = rows.filter((row) => !!row.published_revision_id);
  if (published.length === 0) return null;
  const english = published.find((row) => row.locale === 'en');
  if (english) return english;
  return [...published].sort((a, b) => a.locale.localeCompare(b.locale))[0];
}

interface AdminClientLike {
  from(table: string): unknown;
}

export async function resolveTenantPublicPage(
  adminClient: AdminClientLike,
  tenantSlug: string,
  pageSlug: string,
): Promise<ResolvedTenantPublicPage> {
  if (!TENANT_PUBLIC_SLUG_RE.test(tenantSlug) || !TENANT_PUBLIC_SLUG_RE.test(pageSlug)) {
    return { ok: false };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const client = adminClient as any;

  const { data: tenant } = await client
    .from('tenants')
    .select('id, name, status')
    .eq('slug', tenantSlug)
    .maybeSingle();
  const tenantRow = tenant as { id: string; name: string; status?: string | null } | null;
  if (!tenantRow || (tenantRow.status && tenantRow.status !== 'active')) {
    return { ok: false };
  }

  const { data: pages } = await client
    .from('site_pages')
    .select('id, slug, locale, published_revision_id')
    .eq('scope', 'tenant')
    .eq('tenant_id', tenantRow.id)
    .eq('slug', pageSlug)
    .limit(10);
  const rows = (Array.isArray(pages) ? pages : []) as TenantPageRow[];
  const page = chooseTenantPublishedPage(rows);
  if (!page || !page.published_revision_id) return { ok: false };

  const { data: revision } = await client
    .from('site_page_revisions')
    .select('content')
    .eq('id', page.published_revision_id)
    .maybeSingle();
  const content = (revision as { content?: unknown } | null)?.content;
  const validation = validatePageContent(content);
  if (!validation.ok) return { ok: false };

  return {
    ok: true,
    tenantName: tenantRow.name,
    slug: page.slug,
    locale: page.locale,
    blocks: (content as { blocks: PublicContentBlock[] }).blocks,
  };
}
