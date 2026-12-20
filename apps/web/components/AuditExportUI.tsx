'use client';

import { useState, useCallback } from 'react';
import { normalizeAuditDateRange } from '@/lib/audit/export-range';
import { DownloadGlyph, SpinnerGlyph } from './ExportGlyph';

interface AuditExportUIProps {
  tenantSlug: string;
  dateFrom: string;
  dateTo: string;
  actionType?: string;
  resourceType?: string;
  userId?: string;
  view?: string;
}

export default function AuditExportUI({
  tenantSlug,
  dateFrom,
  dateTo,
  actionType,
  resourceType,
  userId,
  view,
}: AuditExportUIProps) {
  const [startDate, setStartDate] = useState(dateFrom || '');
  const [endDate, setEndDate] = useState(dateTo || '');
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeFilters: string[] = [];
  if (actionType) activeFilters.push(`action ${actionType}`);
  if (resourceType) activeFilters.push(`table ${resourceType}`);
  if (userId) activeFilters.push(`user ${userId}`);
  if (view === 'suspicious' && !actionType) activeFilters.push('suspicious activity');

  const handleExport = useCallback(async () => {
    const range = normalizeAuditDateRange(startDate, endDate);
    if (!range.ok) {
      setError(range.error);
      return;
    }

    setExporting(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (actionType) params.set('action_type', actionType);
      if (resourceType) params.set('resource_type', resourceType);
      if (userId) params.set('user_id', userId);
      if (view === 'suspicious') params.set('view', 'suspicious');
      params.set('format', 'csv');

      const res = await fetch(`/api/${tenantSlug}/audit/export?${params.toString()}`, {
        method: 'GET',
        headers: { Accept: 'text/csv' },
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: 'Export failed' }));
        throw new Error(body.error || `Export failed (${res.status})`);
      }

      const contentType = res.headers.get('Content-Type') || '';
      const disposition = res.headers.get('Content-Disposition') || '';

      if (contentType.includes('text/csv') || disposition.includes('.csv')) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `audit-export-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } else {
        // Unexpected content type — fail loudly instead of opening a
        // mislabeled file (the endpoint contract is CSV-only).
        throw new Error(`Unexpected export format: ${contentType || 'unknown'}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  }, [tenantSlug, startDate, endDate, actionType, resourceType, userId, view]);

  return (
    <section className="ex-slip" aria-labelledby="audit-export-title">
      <div className="ex-slip__head">
        <h2 id="audit-export-title" className="ex-slip__title">
          Export audit log
        </h2>
        <p className="ex-slip__note">
          Prefilled from the filters above and exported with the same action, table, user and view
          filters; the date range here applies to the export only. Writes up to 10,000 of the most
          recent entries as CSV.
        </p>
        {activeFilters.length > 0 && (
          <p className="ex-slip__note">Also filtered by: {activeFilters.join(', ')}.</p>
        )}
      </div>

      <div className="ex-slip__fields">
        <div className="ex-field">
          <label htmlFor="export-date-from">From</label>
          <input
            id="export-date-from"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="br-field"
          />
        </div>
        <div className="ex-field">
          <label htmlFor="export-date-to">To</label>
          <input
            id="export-date-to"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="br-field"
          />
        </div>
      </div>

      <div className="ex-slip__action">
        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={exporting}
          aria-busy={exporting}
          className="ex-btn ex-btn--primary"
        >
          {exporting ? <SpinnerGlyph /> : <DownloadGlyph />}
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
        {error && (
          <p className="ex-note ex-note--error" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
