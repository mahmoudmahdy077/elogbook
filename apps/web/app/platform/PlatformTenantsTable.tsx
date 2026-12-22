'use client';

import { useMemo, useState } from 'react';
import {
  buildTenantStatusRequest,
  checkLifecycleInput,
  lifecycleActionsFor,
  lifecycleErrorMessage,
  filterTenants,
  TENANT_LIFECYCLE_STATUSES,
  normalizeTenantStatus,
  type TenantLifecycleStatus,
} from '@/lib/platform/tenant-lifecycle';

export interface PlatformTenantRow {
  id: string;
  name: string;
  slug: string;
  tenant_type: string;
  status?: string | null;
  status_reason?: string | null;
  status_changed_at?: string | null;
  created_at: string;
  updated_at?: string | null;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : '—';
}

export default function PlatformTenantsTable({
  initialTenants,
  loadError = false,
}: {
  initialTenants: PlatformTenantRow[];
  loadError?: boolean;
}) {
  const [tenants, setTenants] = useState(initialTenants);
  const [pending, setPending] = useState<{ id: string; to: TenantLifecycleStatus } | null>(null);
  const [reason, setReason] = useState('');
  const [archiveConfirmation, setArchiveConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<TenantLifecycleStatus | ''>('');

  const visibleTenants = useMemo(
    () => filterTenants(tenants, { query, status: statusFilter }),
    [tenants, query, statusFilter],
  );
  const selected = pending ? tenants.find((t) => t.id === pending.id) ?? null : null;

  const openAction = (id: string, to: TenantLifecycleStatus) => {
    setPending({ id, to });
    setReason('');
    setArchiveConfirmation('');
    setResult(null);
  };

  const closeAction = () => {
    setPending(null);
    setReason('');
    setArchiveConfirmation('');
  };

  const confirmAction = async () => {
    if (!pending || !selected) return;
    const checked = checkLifecycleInput({
      to: pending.to,
      reason,
      archiveConfirmation,
      tenantSlug: selected.slug,
    });
    if (!checked.ok) {
      setResult({ ok: false, text: checked.error });
      return;
    }

    setBusy(true);
    setResult(null);
    try {
      const expectedUpdatedAt = selected.updated_at ?? new Date().toISOString();
      const res = await fetch(`/api/platform/tenants/${selected.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          buildTenantStatusRequest({
            to: pending.to,
            reason: checked.reason,
            expectedUpdatedAt,
          }),
        ),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        status?: string;
        statusChangedAt?: string | null;
        updatedAt?: string | null;
      };
      if (!res.ok) {
        setResult({ ok: false, text: lifecycleErrorMessage(res.status, data.error) });
        return;
      }
      const nextStatus = normalizeTenantStatus(data.status ?? pending.to);
      setTenants((prev) =>
        prev.map((tenant) =>
          tenant.id === selected.id
            ? {
                ...tenant,
                status: nextStatus,
                status_reason: checked.reason,
                status_changed_at: data.statusChangedAt ?? undefined,
                updated_at: data.updatedAt ?? tenant.updated_at,
              }
            : tenant,
        ),
      );
      const verb =
        pending.to === 'suspended'
          ? 'suspended'
          : pending.to === 'archived'
            ? 'archived'
            : 'reactivated';
      setResult({ ok: true, text: `${selected.name} is now ${verb}. The change is in the audit trail.` });
      setPending(null);
      setReason('');
      setArchiveConfirmation('');
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was saved.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {result && (
        <p
          role="status"
          className={`pf-notice ${result.ok ? 'pf-notice--success' : 'pf-notice--error'}`}
        >
          {result.text}
        </p>
      )}

      <section className="pf-sheet" aria-labelledby="pf-tenants-title">
        <div className="pf-panel-head">
          <h2 id="pf-tenants-title">All tenants</h2>
          <p>
            Newest first. Status decides whether the tenant can operate in the product. Suspend,
            reactivate or archive a tenant below; every change is confirmed and audited.
          </p>
        </div>
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            Search tenants
            <input
              type="search"
              aria-label="Search tenants by name, slug or type"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Name, slug or type"
              className="pf-input"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            Status
            <select
              aria-label="Filter tenants by status"
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(event.target.value as TenantLifecycleStatus | '')
              }
              className="pf-input"
            >
              <option value="">All statuses</option>
              {TENANT_LIFECYCLE_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>
          <p className="pf-note">
            Showing {visibleTenants.length} of {tenants.length} tenants
          </p>
        </div>
        <div className="pf-table-wrap">
          <table className="pf-table pf-table--tenants">
            <caption className="sr-only">Tenants on this installation</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Slug</th>
                <th scope="col">Type</th>
                <th scope="col">Status</th>
                <th scope="col">Updated</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleTenants.map((t) => {
                const status = normalizeTenantStatus(t.status);
                const actions = lifecycleActionsFor(status);
                return (
                  <tr key={t.id}>
                    <td data-label="Name">
                      <span className="pf-name">{t.name}</span>
                    </td>
                    <td data-label="Slug" className="pf-cell-muted pf-cell-code">{t.slug}</td>
                    <td data-label="Type" className="pf-cell-muted">{t.tenant_type}</td>
                    <td data-label="Status">
                      <span className={`pf-chip pf-chip--${status}`}>{status}</span>
                      {t.status_reason && (
                        <span className="pf-cell-muted pf-reason"> · {t.status_reason}</span>
                      )}
                    </td>
                    <td data-label="Updated" className="pf-cell-muted pf-cell-date">
                      {formatDate(t.updated_at ?? t.created_at)}
                    </td>
                    <td data-label="Actions">
                      <div className="pf-row-actions">
                        {actions.map((action) => (
                          <button
                            key={action.to}
                            type="button"
                            onClick={() => openAction(t.id, action.to)}
                            disabled={busy}
                            className={`pf-btn pf-btn--small ${action.destructive ? 'pf-btn--danger' : 'pf-btn--secondary'}`}
                          >
                            {action.label}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {tenants.length === 0 && !loadError && (
                <tr>
                  <td colSpan={6}>
                    <div className="pf-empty">
                      <p className="pf-empty__title">No tenants yet</p>
                      <p className="pf-empty__body">Create the first tenant below.</p>
                    </div>
                  </td>
                </tr>
              )}
              {tenants.length > 0 && visibleTenants.length === 0 && !loadError && (
                <tr>
                  <td colSpan={6}>
                    <div className="pf-empty">
                      <p className="pf-empty__title">No tenants match these filters</p>
                      <p className="pf-empty__body">
                        Try a different search term or status, or clear the filters above.
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {pending && selected && (
          <div className="pf-lifecycle" aria-live="polite">
            <h3 className="pf-group__title">
              {pending.to === 'suspended'
                ? `Suspend ${selected.name}`
                : pending.to === 'archived'
                  ? `Archive ${selected.name}`
                  : `Reactivate ${selected.name}`}
            </h3>
            <p className="pf-group__note">
              {pending.to === 'suspended'
                ? 'Residents and staff will be blocked from creating, submitting and approving cases until the tenant is reactivated.'
                : pending.to === 'archived'
                  ? 'Archiving offboards the tenant: its members can no longer use the workflow. You can reactivate it later if needed.'
                  : 'Existing cases, templates and users stay intact and the tenant becomes operational again.'}
            </p>
            {(pending.to === 'suspended' || pending.to === 'archived') && (
              <div className="pf-field">
                <label htmlFor="pf-lifecycle-reason">Reason (recorded in the audit trail)</label>
                <textarea
                  id="pf-lifecycle-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value.slice(0, 500))}
                  rows={2}
                  className="pf-textarea"
                  placeholder={
                    pending.to === 'suspended'
                      ? 'For example: unpaid invoice, security review'
                      : 'For example: contract ended'
                  }
                />
              </div>
            )}
            {pending.to === 'archived' && (
              <div className="pf-field">
                <label htmlFor="pf-lifecycle-confirm">
                  Type the tenant slug <span className="pf-code">{selected.slug}</span> to confirm
                </label>
                <input
                  id="pf-lifecycle-confirm"
                  value={archiveConfirmation}
                  onChange={(e) => setArchiveConfirmation(e.target.value)}
                  autoComplete="off"
                  className="pf-input pf-input--mono"
                />
              </div>
            )}
            <div className="pf-savebar">
              <button
                type="button"
                onClick={confirmAction}
                disabled={busy}
                className={`pf-btn ${pending.to === 'archived' ? 'pf-btn--danger-solid' : 'pf-btn--primary'}`}
              >
                {busy
                  ? 'Saving…'
                  : pending.to === 'suspended'
                    ? 'Confirm suspension'
                    : pending.to === 'archived'
                      ? 'Confirm archive'
                      : 'Confirm reactivation'}
              </button>
              <button type="button" onClick={closeAction} disabled={busy} className="pf-btn pf-btn--secondary">
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
