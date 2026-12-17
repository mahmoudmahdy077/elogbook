'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  isPageLive,
  pageStatusLabel,
  validateNewPageInput,
  type TenantPageSummary,
} from '@/lib/tenant/site-pages';

export type TenantPageRow = TenantPageSummary;

export default function TenantPagesPanel({
  tenantSlug,
  initialPages,
}: {
  tenantSlug: string;
  initialPages: TenantPageRow[];
}) {
  const router = useRouter();
  const [pages, setPages] = useState<TenantPageRow[]>(initialPages);
  const [slug, setSlug] = useState('');
  const [locale, setLocale] = useState('en');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const create = async () => {
    setResult(null);
    const checked = validateNewPageInput(slug, locale);
    if (!checked.ok) {
      setResult({ ok: false, text: checked.error });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/${encodeURIComponent(tenantSlug)}/admin/pages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: checked.slug, locale: checked.locale, content: { blocks: [] } }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        page?: { id: string; slug: string; locale: string };
      };
      if (!res.ok || !data.page?.id) {
        setResult({ ok: false, text: data.error ?? 'Could not create the page.' });
        return;
      }
      const created: TenantPageRow = {
        id: data.page.id,
        slug: data.page.slug,
        locale: data.page.locale,
        published_revision_id: null,
      };
      setPages((prev) =>
        [...prev, created].sort((a, b) => a.slug.localeCompare(b.slug)),
      );
      setSlug('');
      setResult({ ok: true, text: 'Draft page created. Add content in the editor.' });
      router.push(`/${tenantSlug}/admin/pages/${created.id}`);
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was created.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6">
      <section className="panel p-5" aria-labelledby="tenant-pages-create-title">
        <h2 id="tenant-pages-create-title" className="mb-1 text-lg font-semibold">
          Create a page
        </h2>
        <p className="mb-4 text-sm text-text-secondary">
          Start with an empty draft. Slugs are fixed after creation because public links use them.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="tenant-page-slug" className="mb-1 block text-sm font-medium">
              Slug
            </label>
            <input
              id="tenant-page-slug"
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="about-us"
              className="w-56 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              disabled={busy}
            />
          </div>
          <div>
            <label htmlFor="tenant-page-locale" className="mb-1 block text-sm font-medium">
              Locale
            </label>
            <input
              id="tenant-page-locale"
              type="text"
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
              className="w-28 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              disabled={busy}
            />
          </div>
          <button
            type="button"
            onClick={() => void create()}
            disabled={busy}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {busy ? 'Creating…' : 'Create draft page'}
          </button>
        </div>
        {result ? (
          <p
            role={result.ok ? 'status' : 'alert'}
            className={result.ok ? 'mt-3 text-sm text-text-secondary' : 'mt-3 text-sm text-red-600'}
          >
            {result.text}
          </p>
        ) : null}
      </section>

      <section className="panel p-5" aria-labelledby="tenant-pages-list-title">
        <h2 id="tenant-pages-list-title" className="mb-3 text-lg font-semibold">
          Your pages
        </h2>
        {pages.length === 0 ? (
          <p className="text-sm text-text-muted">No public pages yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {pages.map((page) => (
              <li key={page.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-sm font-medium">{page.slug}</p>
                  <p className="text-xs text-text-muted">
                    Locale {page.locale} · {pageStatusLabel(page)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isPageLive(page) ? (
                    <a
                      href={`/p/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(page.slug)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-backdrop"
                    >
                      Open public page
                    </a>
                  ) : null}
                  <Link
                    href={`/${tenantSlug}/admin/pages/${page.id}`}
                    className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-backdrop"
                  >
                    Open editor
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
