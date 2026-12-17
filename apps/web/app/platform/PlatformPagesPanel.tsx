'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  pageStatusLabel,
  validatePlatformPageInput,
  type PlatformPageSummary,
} from '@/lib/platform/site-pages';

export default function PlatformPagesPanel({
  initialPages,
  initialError = null,
}: {
  initialPages: PlatformPageSummary[];
  initialError?: string | null;
}) {
  const router = useRouter();
  const [pages, setPages] = useState<PlatformPageSummary[]>(initialPages);
  const [slug, setSlug] = useState('');
  const [locale, setLocale] = useState('en');
  const [busy, setBusy] = useState(false);
  const error = initialError;
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const create = async () => {
    setResult(null);
    const checked = validatePlatformPageInput(slug, locale);
    if (!checked.ok) {
      setResult({ ok: false, text: checked.error });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/platform/pages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: checked.slug,
          locale: checked.locale,
          content: { blocks: [] },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        page?: { id: string; slug: string; locale: string };
      };
      if (!res.ok || !data.page?.id) {
        setResult({ ok: false, text: data.error ?? 'Could not create the page.' });
        return;
      }
      const created: PlatformPageSummary = {
        id: data.page.id,
        slug: data.page.slug,
        locale: data.page.locale,
        published_revision_id: null,
      };
      setPages((prev) => [...prev, created].sort((a, b) => a.slug.localeCompare(b.slug)));
      setSlug('');
      setResult({ ok: true, text: 'Draft page created. Add content in the editor.' });
      router.push(`/platform/pages/${created.id}`);
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was created.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6">
      <section className="pf-sheet" aria-labelledby="pf-pages-create-title">
        <div className="pf-panel-head">
          <h2 id="pf-pages-create-title">Create a page</h2>
          <p>
            Platform-authored editorial pages served at <code>/pub/&lt;slug&gt;</code>. Start with an
            empty draft; the slug is fixed after creation because public links use it.
          </p>
        </div>
        <div className="pf-group">
          <div className="pf-field">
            <label htmlFor="pf-page-slug">Slug</label>
            <input
              id="pf-page-slug"
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="about"
              className="pf-input"
              disabled={busy}
            />
          </div>
          <div className="pf-field">
            <label htmlFor="pf-page-locale">Locale</label>
            <input
              id="pf-page-locale"
              type="text"
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
              className="pf-input"
              disabled={busy}
            />
          </div>
        </div>
        <div className="pf-savebar">
          <button
            type="button"
            onClick={() => void create()}
            disabled={busy}
            className="pf-btn pf-btn--primary"
          >
            {busy ? 'Creating…' : 'Create draft page'}
          </button>
          {result ? (
            <p
              role={result.ok ? 'status' : 'alert'}
              className={result.ok ? 'pf-note pf-note--success' : 'pf-note pf-note--error'}
            >
              {result.text}
            </p>
          ) : null}
        </div>
      </section>

      <section className="pf-sheet" aria-labelledby="pf-pages-list-title">
        <div className="pf-panel-head">
          <h2 id="pf-pages-list-title">Platform pages</h2>
          <p>Global pages only. Drafts are never served publicly.</p>
        </div>
        {error ? (
          <p className="pf-notice pf-notice--error" role="alert">
            {error}
          </p>
        ) : null}
        {pages.length === 0 ? (
          <p className="pf-note">No platform pages yet.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {pages.map((page) => (
              <li key={page.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">{page.slug}</p>
                  <p className="text-xs text-text-muted">
                    Locale {page.locale} · {pageStatusLabel(page)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {page.published_revision_id ? (
                    <a
                      href={`/pub/${encodeURIComponent(page.slug)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="pf-btn pf-btn--secondary"
                    >
                      Open public page
                    </a>
                  ) : null}
                  <Link
                    href={`/platform/pages/${page.id}`}
                    className="pf-btn pf-btn--secondary"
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
