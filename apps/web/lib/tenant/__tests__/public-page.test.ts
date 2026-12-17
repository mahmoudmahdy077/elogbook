import { describe, it, expect, vi } from 'vitest';
import { chooseTenantPublishedPage, resolveTenantPublicPage } from '../public-page';

interface Options {
  tenant?: { id: string; name: string; status?: string } | null;
  pages?: Array<Record<string, unknown>>;
  revision?: Record<string, unknown> | null;
}

function mockAdmin(opts: Options = {}) {
  const from = vi.fn((table: string) => {
    if (table === 'tenants') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: opts.tenant ?? null, error: null }),
          }),
        }),
      };
    }
    if (table === 'site_pages') {
      return {
        select: () => {
          const chain: Record<string, (...args: never[]) => unknown> = {};
          chain.eq = () => chain;
          chain.limit = () => Promise.resolve({ data: opts.pages ?? [], error: null });
          return chain;
        },
      };
    }
    if (table === 'site_page_revisions') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: opts.revision ?? null, error: null }),
          }),
        }),
      };
    }
    throw new Error(`unexpected table ${table}`);
  });
  return { from };
}

const TENANT = { id: 'tenant-a', name: 'Cairo Hospital', status: 'active' };
const PAGE = {
  id: 'page-1',
  slug: 'about-us',
  locale: 'en',
  published_revision_id: 'rev-1',
};
const REVISION = {
  content: { blocks: [{ type: 'text', body: 'Welcome to our public page' }] },
};

describe('chooseTenantPublishedPage', () => {
  it('ignores draft-only rows and prefers English', () => {
    expect(
      chooseTenantPublishedPage([
        { slug: 'about', locale: 'en', published_revision_id: null },
      ]),
    ).toBeNull();
    const picked = chooseTenantPublishedPage([
      { slug: 'about', locale: 'fr', published_revision_id: 'rev-fr' },
      { slug: 'about', locale: 'en', published_revision_id: 'rev-en' },
      { slug: 'about', locale: 'ar', published_revision_id: null },
    ]);
    expect(picked?.locale).toBe('en');
  });

  it('falls back to the first locale deterministically', () => {
    const picked = chooseTenantPublishedPage([
      { slug: 'about', locale: 'fr', published_revision_id: 'rev-fr' },
      { slug: 'about', locale: 'ar', published_revision_id: 'rev-ar' },
    ]);
    expect(picked?.locale).toBe('ar');
  });
});

describe('resolveTenantPublicPage', () => {
  it('rejects invalid slugs without querying the database', async () => {
    const admin = mockAdmin();
    const result = await resolveTenantPublicPage(admin, 'Bad Slug', 'about-us');
    expect(result.ok).toBe(false);
    expect(admin.from).not.toHaveBeenCalled();
  });

  it('returns not found for unknown or suspended tenants', async () => {
    expect(
      (await resolveTenantPublicPage(mockAdmin({ tenant: null }), 'cairo', 'about')).ok,
    ).toBe(false);
    expect(
      (
        await resolveTenantPublicPage(
          mockAdmin({ tenant: { ...TENANT, status: 'suspended' }, pages: [PAGE], revision: REVISION }),
          'cairo',
          'about-us',
        )
      ).ok,
    ).toBe(false);
  });

  it('returns not found when the page has no published pointer', async () => {
    const admin = mockAdmin({
      tenant: TENANT,
      pages: [{ ...PAGE, published_revision_id: null }],
      revision: REVISION,
    });
    expect((await resolveTenantPublicPage(admin, 'cairo', 'about-us')).ok).toBe(false);
  });

  it('returns validated blocks for the published revision', async () => {
    const admin = mockAdmin({ tenant: TENANT, pages: [PAGE], revision: REVISION });
    const result = await resolveTenantPublicPage(admin, 'cairo', 'about-us');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.tenantName).toBe('Cairo Hospital');
      expect(result.blocks).toEqual([{ type: 'text', body: 'Welcome to our public page' }]);
    }
  });

  it('returns not found when stored content fails validation', async () => {
    const admin = mockAdmin({
      tenant: TENANT,
      pages: [PAGE],
      revision: { content: { blocks: [{ type: 'script', body: '<script>x</script>' }] } },
    });
    expect((await resolveTenantPublicPage(admin, 'cairo', 'about-us')).ok).toBe(false);
  });
});
