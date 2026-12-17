/**
 * S1-L7: platform public-page list/create helpers.
 * Mirrors the validation in /api/platform/pages so the UI rejects obvious
 * mistakes early; the API remains authoritative.
 */
export const PLATFORM_PAGE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PLATFORM_PAGE_LOCALE_RE = /^[a-z]{2}(-[A-Z]{2})?$/;

export interface PlatformPageSummary {
  id: string;
  slug: string;
  locale: string;
  published_revision_id: string | null;
  created_at?: string;
  updated_at?: string;
}

export function pageStatusLabel(page: Pick<PlatformPageSummary, 'published_revision_id'>): string {
  return page.published_revision_id ? 'Published' : 'Draft only';
}

export function validatePlatformPageInput(
  rawSlug: unknown,
  rawLocale: unknown,
): { ok: true; slug: string; locale: string } | { ok: false; error: string } {
  const slug = typeof rawSlug === 'string' ? rawSlug.trim() : '';
  const locale = typeof rawLocale === 'string' && rawLocale.trim() ? rawLocale.trim() : 'en';
  if (!slug) return { ok: false, error: 'Enter a page slug.' };
  if (!PLATFORM_PAGE_SLUG_RE.test(slug)) {
    return { ok: false, error: 'Slug must be lowercase letters and numbers with single dashes.' };
  }
  if (!PLATFORM_PAGE_LOCALE_RE.test(locale)) {
    return { ok: false, error: 'Locale must look like en or en-US.' };
  }
  return { ok: true, slug, locale };
}
