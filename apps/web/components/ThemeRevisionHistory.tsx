'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  describeThemeRevision,
  formatThemeRevisionDate,
  isCurrentThemeRevision,
  type ThemeRevision,
} from '@/lib/tenant/theme-revisions';

export default function ThemeRevisionHistory({
  tenantSlug,
  revisions,
  currentBranding,
  canRevert,
}: {
  tenantSlug: string;
  revisions: ThemeRevision[];
  currentBranding: Record<string, unknown>;
  canRevert: boolean;
}) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function handleRevert(revision: ThemeRevision) {
    if (!canRevert || pendingId) return;
    setPendingId(revision.id);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/${encodeURIComponent(tenantSlug)}/admin/branding`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revert_revision_id: revision.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setMessage(`Reverted to version ${revision.version}. It was saved as a new version.`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revert branding.');
    } finally {
      setPendingId(null);
    }
  }

  return (
    <section className="panel p-4 mt-6 space-y-3" aria-labelledby="theme-history-h">
      <div>
        <h2 id="theme-history-h" className="text-sm font-medium">
          Branding history
        </h2>
        <p className="text-xs text-text-muted mt-1">
          Every saved theme is kept as a version. Reverting publishes the old values as a new
          version, so you can always switch back.
        </p>
      </div>

      {!canRevert && revisions.length > 0 && (
        <p className="text-xs text-text-muted">
          Reverting requires custom branding on your plan. History is read-only.
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-text-secondary">
          {message}
        </p>
      )}

      {revisions.length === 0 ? (
        <p className="text-sm text-text-muted">
          No saved versions yet. Saving branding creates a version you can return to.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {revisions.map((revision) => {
            const current = isCurrentThemeRevision(revision.config, currentBranding);
            return (
              <li
                key={revision.id}
                data-testid="theme-revision-row"
                className="py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-text-primary">
                    Version {revision.version}
                    {current && (
                      <span className="ml-2 rounded-full border border-border px-2 py-0.5 font-mono text-[11px] uppercase tracking-wide text-text-muted">
                        Current
                      </span>
                    )}
                    <span className="ml-2 text-xs font-normal text-text-muted">
                      {formatThemeRevisionDate(revision.createdAt)}
                    </span>
                  </p>
                  <p className="text-xs text-text-muted mt-0.5 break-words">
                    {describeThemeRevision(revision.config)}
                  </p>
                </div>
                {canRevert && !current && (
                  <button
                    type="button"
                    onClick={() => void handleRevert(revision)}
                    disabled={pendingId !== null}
                    className="rounded-lg border border-border-active px-3 py-1.5 text-xs font-medium text-text-secondary hover:border-primary-glow disabled:opacity-50"
                  >
                    {pendingId === revision.id ? 'Reverting…' : `Revert to v${revision.version}`}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
