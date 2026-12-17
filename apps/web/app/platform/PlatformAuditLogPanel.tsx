'use client';

import { useState } from 'react';
import {
  actionLabel,
  shortActor,
  type PlatformAuditEntry,
} from '@/lib/platform/audit-log';

function formatTime(value: string): string {
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : value;
}

function StateDetails({ entry }: { entry: PlatformAuditEntry }) {
  const hasDetail =
    entry.beforeState !== null ||
    entry.afterState !== null ||
    entry.metadata !== null;
  if (!hasDetail) return null;
  return (
    <details className="mt-1 text-xs">
      <summary className="cursor-pointer text-fg-primary">Details</summary>
      <div className="mt-1 grid gap-2 md:grid-cols-3">
        {entry.beforeState !== null ? (
          <div>
            <p className="font-medium text-text-secondary">Before</p>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-backdrop p-2 text-[11px]">
              {JSON.stringify(entry.beforeState, null, 2)}
            </pre>
          </div>
        ) : null}
        {entry.afterState !== null ? (
          <div>
            <p className="font-medium text-text-secondary">After</p>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-backdrop p-2 text-[11px]">
              {JSON.stringify(entry.afterState, null, 2)}
            </pre>
          </div>
        ) : null}
        {entry.metadata !== null ? (
          <div>
            <p className="font-medium text-text-secondary">Metadata</p>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-backdrop p-2 text-[11px]">
              {JSON.stringify(entry.metadata, null, 2)}
            </pre>
          </div>
        ) : null}
      </div>
    </details>
  );
}

export default function PlatformAuditLogPanel({
  initialEntries,
  initialError = null,
}: {
  initialEntries: PlatformAuditEntry[];
  initialError?: string | null;
}) {
  const [entries, setEntries] = useState<PlatformAuditEntry[]>(initialEntries);
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/platform/audit-logs?limit=25');
      const data = (await res.json().catch(() => ({}))) as {
        entries?: PlatformAuditEntry[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.entries)) {
        setError(data.error ?? 'Could not load the audit trail.');
        return;
      }
      setEntries(data.entries);
    } catch {
      setError('Network error. The audit trail was not refreshed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="pf-sheet" aria-labelledby="pf-audit-trail-title">
      <div className="pf-panel-head">
        <h2 id="pf-audit-trail-title">Audit trail</h2>
        <p>
          The latest 25 platform actions, newest first. Every platform change records its actor and
          before/after state here; this view is read-only.
        </p>
      </div>

      <div className="mb-3">
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="pf-btn pf-btn--secondary"
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {error ? (
        <p className="pf-notice pf-notice--error" role="alert">
          {error}
        </p>
      ) : null}

      {entries.length === 0 ? (
        <p className="pf-note">No platform audit entries yet.</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {entries.map((entry) => (
            <li key={entry.id} className="py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">{actionLabel(entry.action)}</p>
                <time className="font-mono text-xs text-text-muted" dateTime={entry.createdAt}>
                  {formatTime(entry.createdAt)}
                </time>
              </div>
              <p className="text-xs text-text-secondary">
                {entry.resourceType}
                {entry.resourceId ? ` · ${entry.resourceId}` : ''} · actor{' '}
                <span className="font-mono" title={entry.actorId}>
                  {shortActor(entry.actorId)}
                </span>
              </p>
              <StateDetails entry={entry} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
