'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  DEFAULT_TENANT_PAGE_DRAFT,
  parseDraftContent,
  type TenantPageRevision,
} from '@/lib/tenant/site-pages';

export default function TenantPageEditor({
  tenantSlug,
  pageId,
  pageSlug,
  revisions,
  publishedId,
  revisionsError = null,
}: {
  tenantSlug: string;
  pageId: string;
  pageSlug?: string;
  revisions: TenantPageRevision[];
  publishedId: string | null;
  revisionsError?: string | null;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(DEFAULT_TENANT_PAGE_DRAFT);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const apiBase = `/api/${encodeURIComponent(tenantSlug)}/admin/pages/${encodeURIComponent(pageId)}`;

  async function saveDraft() {
    setError(null);
    setSuccess(null);
    const parsed = parseDraftContent(draft);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(apiBase, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: parsed.content }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; revision?: { id?: string } };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setSuccess(`Draft saved (${data.revision?.id?.slice(0, 8) ?? 'ok'})`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setLoading(false);
    }
  }

  async function publish(revisionId: string) {
    setError(null);
    setSuccess(null);
    setLoading(true);
    try {
      const res = await fetch(`${apiBase}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revision_id: revisionId,
          expected_current_revision_id: publishedId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setSuccess('Published');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Publish failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="panel p-5" aria-labelledby="tenant-composer-title">
        <div className="mb-3">
          <h2 id="tenant-composer-title" className="text-lg font-semibold">Draft composer</h2>
          <p className="mt-1 text-sm text-text-muted">
            Structured JSON only. Unknown block types, script URLs, and HTML in text fields are rejected on save.
          </p>
        </div>
        <label htmlFor="tenant-page-draft" className="sr-only">Draft content as JSON</label>
        <textarea
          id="tenant-page-draft"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={16}
          spellCheck={false}
          className="w-full rounded-lg border border-border bg-surface p-3 font-mono text-xs"
        />
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={() => void saveDraft()}
            disabled={loading}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {loading ? 'Saving…' : 'Save draft'}
          </button>
          {success ? <p className="text-sm text-text-secondary" role="status">{success}</p> : null}
        </div>
        {error ? <p className="mt-3 text-sm text-red-600" role="alert">{error}</p> : null}
      </section>

      <section className="panel p-5" aria-labelledby="tenant-revisions-title">
        <div className="mb-3">
          <h2 id="tenant-revisions-title" className="text-lg font-semibold">Revisions</h2>
          <p className="mt-1 text-sm text-text-muted">
            Publishing a revision updates the published pointer; earlier revisions stay in the list.
          </p>
          {publishedId && pageSlug ? (
            <a
              href={`/p/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(pageSlug)}`}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-block text-sm text-fg-primary hover:underline"
            >
              Open public page
            </a>
          ) : null}
        </div>
        <ul className="divide-y divide-border">
          {revisions.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-mono text-sm">{r.id.slice(0, 8)}</p>
                <p className="text-xs text-text-muted">
                  {r.status}, {new Date(r.created_at).toLocaleString()}
                </p>
              </div>
              {r.id === publishedId ? (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium">Published</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void publish(r.id)}
                  disabled={loading}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-backdrop disabled:opacity-60"
                >
                  {r.status === 'archived' ? 'Republish' : 'Publish'}
                </button>
              )}
            </li>
          ))}
          {revisions.length === 0 &&
            (revisionsError ? (
              <li className="py-3 text-sm text-red-600" role="alert">{revisionsError}</li>
            ) : (
              <li className="py-3 text-sm text-text-muted">No revisions yet.</li>
            ))}
        </ul>
      </section>
    </div>
  );
}
