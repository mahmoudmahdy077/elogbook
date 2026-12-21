'use client';

import { useMemo, useState, type FormEvent } from 'react';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_DATE_PRESETS,
  actionLabel,
  auditPresetDateRange,
  platformAuditExportHref,
  shortActor,
  type AuditDatePreset,
  type PlatformAuditEntry,
} from '@/lib/platform/audit-log';

const DEFAULT_PAGE_LIMIT = 25;
const PAGE_LIMIT_OPTIONS = [25, 50, 100] as const;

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
  actorNames = {},
  initialError = null,
  initialHasNext = false,
}: {
  initialEntries: PlatformAuditEntry[];
  actorNames?: Record<string, string>;
  initialError?: string | null;
  initialHasNext?: boolean;
}) {
  const [entries, setEntries] = useState<PlatformAuditEntry[]>(initialEntries);
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState('');
  const [resource, setResource] = useState('');
  const [actor, setActor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [fromDraft, setFromDraft] = useState('');
  const [toDraft, setToDraft] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(DEFAULT_PAGE_LIMIT);
  const [hasNext, setHasNext] = useState(initialHasNext);

  const actionOptions = useMemo(() => {
    const options = new Set<string>(Object.keys(AUDIT_ACTION_LABELS));
    for (const entry of initialEntries) options.add(entry.action);
    for (const entry of entries) options.add(entry.action);
    if (action) options.add(action);
    return Array.from(options).sort((a, b) => actionLabel(a).localeCompare(actionLabel(b)));
  }, [initialEntries, entries, action]);

  const resourceOptions = useMemo(() => {
    const options = new Set<string>();
    for (const entry of initialEntries) options.add(entry.resourceType);
    for (const entry of entries) options.add(entry.resourceType);
    if (resource) options.add(resource);
    return Array.from(options).sort((a, b) => a.localeCompare(b));
  }, [initialEntries, entries, resource]);

  const actorLabel = (id: string) => actorNames[id] || shortActor(id);

  const actorOptions = useMemo(() => {
    const options = new Set<string>();
    for (const entry of initialEntries) options.add(entry.actorId);
    for (const entry of entries) options.add(entry.actorId);
    if (actor) options.add(actor);
    const label = (id: string) => actorNames[id] || shortActor(id);
    return Array.from(options).sort((a, b) => label(a).localeCompare(label(b)));
  }, [initialEntries, entries, actor, actorNames]);

  const load = async (
    nextPage: number,
    nextAction: string,
    nextResource: string,
    nextFrom = from,
    nextTo = to,
    nextActor = actor,
    nextLimit = limit,
  ) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: String(nextLimit) });
      if (nextAction) params.set('action', nextAction);
      if (nextResource) params.set('resource_type', nextResource);
      if (nextActor) params.set('actor_user_id', nextActor);
      if (nextFrom) params.set('from', nextFrom);
      if (nextTo) params.set('to', nextTo);
      if (nextPage > 1) params.set('page', String(nextPage));
      const res = await fetch(`/api/platform/audit-logs?${params.toString()}`);
      const data = (await res.json().catch(() => ({}))) as {
        entries?: PlatformAuditEntry[];
        error?: string;
        page?: number;
        hasNext?: boolean;
      };
      if (!res.ok || !Array.isArray(data.entries)) {
        setError(data.error ?? 'Could not load the audit trail.');
        return;
      }
      setEntries(data.entries);
      setPage(typeof data.page === 'number' && data.page > 0 ? data.page : nextPage);
      setHasNext(data.hasNext === true);
    } catch {
      setError('Network error. The audit trail was not refreshed.');
    } finally {
      setLoading(false);
    }
  };

  const refresh = () => load(page, action, resource, from, to, actor);

  const changeAction = (value: string) => {
    setAction(value);
    setPage(1);
    void load(1, value, resource, from, to, actor);
  };

  const changeResource = (value: string) => {
    setResource(value);
    setPage(1);
    void load(1, action, value, from, to, actor);
  };

  const changeActor = (value: string) => {
    setActor(value);
    setPage(1);
    void load(1, action, resource, from, to, value);
  };

  const changeLimit = (value: number) => {
    const nextLimit = (PAGE_LIMIT_OPTIONS as readonly number[]).includes(value)
      ? value
      : DEFAULT_PAGE_LIMIT;
    setLimit(nextLimit);
    setPage(1);
    void load(1, action, resource, from, to, actor, nextLimit);
  };

  const applyDates = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextFrom = fromDraft.trim();
    const nextTo = toDraft.trim();
    setFrom(nextFrom);
    setTo(nextTo);
    setPage(1);
    void load(1, action, resource, nextFrom, nextTo, actor);
  };

  const applyPreset = (preset: AuditDatePreset) => {
    const range = auditPresetDateRange(preset, new Date());
    setFromDraft(range.from);
    setToDraft(range.to);
    setFrom(range.from);
    setTo(range.to);
    setPage(1);
    void load(1, action, resource, range.from, range.to, actor);
  };

  const clearDates = () => {
    setFromDraft('');
    setToDraft('');
    setFrom('');
    setTo('');
    setPage(1);
    void load(1, action, resource, '', '', actor);
  };

  const clearFilters = () => {
    setAction('');
    setResource('');
    setActor('');
    setFromDraft('');
    setToDraft('');
    setFrom('');
    setTo('');
    setPage(1);
    void load(1, '', '', '', '', '');
  };

  const hasDateFilter = Boolean(from || to);
  const hasAnyFilter = Boolean(action || resource || actor || hasDateFilter);

  return (
    <section className="pf-sheet" aria-labelledby="pf-audit-trail-title">
      <div className="pf-panel-head">
        <h2 id="pf-audit-trail-title">Audit trail</h2>
        <p>
          Platform actions, newest first, {limit} per page. Every platform change records its
          actor and before/after state here; this view is read-only.
        </p>
      </div>

      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          Action
          <select
            aria-label="Filter audit trail by action"
            value={action}
            onChange={(event) => changeAction(event.target.value)}
            disabled={loading}
            className="rounded border border-border bg-backdrop px-2 py-1 text-sm text-fg-primary"
          >
            <option value="">All actions</option>
            {actionOptions.map((option) => (
              <option key={option} value={option}>
                {actionLabel(option)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          Table
          <select
            aria-label="Filter audit trail by table"
            value={resource}
            onChange={(event) => changeResource(event.target.value)}
            disabled={loading}
            className="rounded border border-border bg-backdrop px-2 py-1 text-sm text-fg-primary"
          >
            <option value="">All tables</option>
            {resourceOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          Actor
          <select
            aria-label="Filter audit trail by actor"
            value={actor}
            onChange={(event) => changeActor(event.target.value)}
            disabled={loading}
            className="rounded border border-border bg-backdrop px-2 py-1 text-sm text-fg-primary"
          >
            <option value="">All actors</option>
            {actorOptions.map((option) => (
              <option key={option} value={option}>
                {actorLabel(option)}
              </option>
            ))}
          </select>
        </label>
        <form onSubmit={applyDates} className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            From date
            <input
              type="date"
              aria-label="Filter audit trail from date"
              value={fromDraft}
              onChange={(event) => setFromDraft(event.target.value)}
              disabled={loading}
              className="rounded border border-border bg-backdrop px-2 py-1 text-sm text-fg-primary"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            To date
            <input
              type="date"
              aria-label="Filter audit trail to date"
              value={toDraft}
              onChange={(event) => setToDraft(event.target.value)}
              disabled={loading}
              className="rounded border border-border bg-backdrop px-2 py-1 text-sm text-fg-primary"
            />
          </label>
          {AUDIT_DATE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset.id)}
              disabled={loading}
              className="pf-btn pf-btn--secondary"
              title={`UTC days: last ${preset.days} days including today`}
            >
              {preset.label}
            </button>
          ))}
          <button type="submit" disabled={loading} className="pf-btn pf-btn--secondary">
            Apply dates
          </button>
          {hasDateFilter ? (
            <button
              type="button"
              onClick={() => clearDates()}
              disabled={loading}
              className="pf-btn pf-btn--secondary"
            >
              Clear dates
            </button>
          ) : null}
        </form>
        {hasAnyFilter ? (
          <button
            type="button"
            onClick={() => clearFilters()}
            disabled={loading}
            className="pf-btn pf-btn--secondary"
          >
            Clear filters
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="pf-btn pf-btn--secondary"
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
        <a
          href={platformAuditExportHref({ action, resourceType: resource, actorId: actor, from, to })}
          className="pf-btn pf-btn--secondary"
          title="Download the filtered audit trail as CSV (up to 10,000 newest entries)"
        >
          Export CSV
        </a>
      </div>

      {error ? (
        <p className="pf-notice pf-notice--error" role="alert">
          {error}
        </p>
      ) : null}

      {entries.length === 0 ? (
        <p className="pf-note">
          {hasAnyFilter
            ? 'No platform audit entries match these filters.'
            : 'No platform audit entries yet.'}
        </p>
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
                <span className={actorNames[entry.actorId] ? undefined : 'font-mono'} title={entry.actorId}>
                  {actorLabel(entry.actorId)}
                </span>
              </p>
              <StateDetails entry={entry} />
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => void load(page - 1, action, resource, from, to, actor)}
          disabled={loading || page <= 1}
          className="pf-btn pf-btn--secondary"
        >
          Previous page
        </button>
        <span className="text-xs text-text-muted">Page {page}</span>
        <button
          type="button"
          onClick={() => void load(page + 1, action, resource, from, to, actor)}
          disabled={loading || !hasNext}
          className="pf-btn pf-btn--secondary"
        >
          Next page
        </button>
        <label className="ml-auto flex items-center gap-2 text-xs text-text-secondary">
          Per page
          <select
            aria-label="Audit entries per page"
            value={limit}
            onChange={(event) => changeLimit(Number(event.target.value))}
            disabled={loading}
            className="rounded border border-border bg-backdrop px-2 py-1 text-sm text-fg-primary"
          >
            {PAGE_LIMIT_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}
