'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface Revision {
  id: string;
  status: string;
  created_at: string;
}

/**
 * Platform page editor (T25). Structured-JSON composer with server-side
 * validation on save, explicit publish with optimistic concurrency, and
 * revert by republishing a prior revision (revision rows keep their
 * content/author; only lifecycle statuses move). Reordering is cut/paste
 * in this release; the block model (not free HTML) is what makes even a
 * textarea safe.
 */
export default function PageEditor({
  pageId,
  revisions,
  publishedId,
  revisionsError = null,
}: {
  pageId: string;
  revisions: Revision[];
  publishedId: string | null;
  revisionsError?: string | null;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState('{\n  "blocks": [\n    { "type": "text", "body": "" }\n  ]\n}');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function saveDraft() {
    setError(null);
    setSuccess(null);
    let content: unknown;
    try {
      content = JSON.parse(draft);
    } catch {
      setError('Draft is not valid JSON');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/platform/pages/${pageId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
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
      const res = await fetch(`/api/platform/pages/${pageId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision_id: revisionId, expected_current_revision_id: publishedId }),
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
    <div className="pf-editor">
      <section className="pf-sheet pf-editor__composer" aria-labelledby="pf-composer-title">
        <div className="pf-panel-head">
          <h2 id="pf-composer-title">Draft composer</h2>
          <p>
            Structured JSON only. Unknown block types, script URLs, and HTML in text fields are rejected on save.
          </p>
        </div>
        <label htmlFor="pf-draft" className="sr-only">Draft content as JSON</label>
        <textarea
          id="pf-draft"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={18}
          spellCheck={false}
          className="pf-textarea pf-textarea--mono"
        />
        <div className="pf-editor__actions">
          <button type="button" onClick={saveDraft} disabled={loading} className="pf-btn pf-btn--primary">
            {loading ? 'Saving…' : 'Save draft'}
          </button>
          {success && (
            <p className="pf-note pf-note--success" role="status">{success}</p>
          )}
        </div>
        {error && (
          <p className="pf-notice pf-notice--error" role="alert">{error}</p>
        )}
      </section>

      <section className="pf-sheet" aria-labelledby="pf-revisions-title">
        <div className="pf-panel-head">
          <h2 id="pf-revisions-title">Revisions</h2>
          <p>Publishing a revision makes it live; every earlier revision stays in the list.</p>
        </div>
        <ul className="pf-revisions">
          {revisions.map((r) => (
            <li key={r.id} className="pf-revision">
              <div>
                <p className="pf-revision__id">
                  {r.id.slice(0, 8)}
                </p>
                <p className="pf-revision__meta">
                  {r.status}, {new Date(r.created_at).toLocaleString()}
                </p>
              </div>
              {r.id === publishedId ? (
                <span className="pf-chip pf-chip--live" aria-current="page">Live</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void publish(r.id)}
                  disabled={loading}
                  className="pf-btn pf-btn--secondary"
                >
                  {r.status === 'archived' ? 'Republish' : 'Publish'}
                </button>
              )}
            </li>
          ))}
          {revisions.length === 0 &&
            (revisionsError ? (
              <p className="pf-notice pf-notice--error" role="alert">{revisionsError}</p>
            ) : (
              <p className="pf-note">No revisions yet.</p>
            ))}
        </ul>
      </section>
    </div>
  );
}
