/**
 * Tenant public-page helpers shared by the admin list and editor (S5-L8).
 * Slug/locale rules mirror /api/[tenant]/admin/pages exactly so the client
 * rejects obvious mistakes before the request; the API stays authoritative.
 */
export const TENANT_PAGE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TENANT_PAGE_LOCALE_RE = /^[a-z]{2}(-[A-Z]{2})?$/;
export const DEFAULT_TENANT_PAGE_DRAFT = `{
  "blocks": [
    { "type": "text", "body": "" }
  ]
}`;

export interface TenantPageSummary {
  id: string;
  slug: string;
  locale: string;
  published_revision_id: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface TenantPageRevision {
  id: string;
  status: string;
  created_at: string;
}

export function normalizePageSlug(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function validateNewPageInput(
  rawSlug: unknown,
  rawLocale: unknown,
): { ok: true; slug: string; locale: string } | { ok: false; error: string } {
  const slug = normalizePageSlug(rawSlug);
  const locale = typeof rawLocale === 'string' && rawLocale.trim() ? rawLocale.trim() : 'en';
  if (!slug) return { ok: false, error: 'Enter a page slug.' };
  if (!TENANT_PAGE_SLUG_RE.test(slug)) {
    return { ok: false, error: 'Slug must be lowercase letters and numbers with single dashes.' };
  }
  if (!TENANT_PAGE_LOCALE_RE.test(locale)) {
    return { ok: false, error: 'Locale must look like en or en-US.' };
  }
  return { ok: true, slug, locale };
}

export function parseDraftContent(
  text: string,
): { ok: true; content: unknown } | { ok: false; error: string } {
  try {
    const content = JSON.parse(text) as unknown;
    if (content === null || typeof content !== 'object' || Array.isArray(content)) {
      return { ok: false, error: 'Draft must be a JSON object with a blocks list.' };
    }
    return { ok: true, content };
  } catch {
    return { ok: false, error: 'Draft is not valid JSON.' };
  }
}

export function isPageLive(page: Pick<TenantPageSummary, 'published_revision_id'>): boolean {
  return !!page.published_revision_id;
}

export function pageStatusLabel(page: Pick<TenantPageSummary, 'published_revision_id'>): string {
  return isPageLive(page) ? 'Published' : 'Draft only';
}
