'use client';

import { useState } from 'react';
import { buildCasesCsv, type CaseCsvRow } from '@/lib/cases-csv';
import { DownloadGlyph } from './ExportGlyph';

export default function ExportCsvButton({ entries }: { entries: CaseCsvRow[] }) {
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleExport() {
    setExporting(true);
    setError(null);
    try {
      // Let the busy state paint before the (small) synchronous build.
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
        else setTimeout(resolve, 0);
      });
      const csv = buildCasesCsv(entries);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cases-${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The export could not be prepared.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="ex-action">
      <button
        type="button"
        onClick={() => void handleExport()}
        disabled={exporting || entries.length === 0}
        aria-busy={exporting}
        className="ex-btn ex-btn--secondary"
      >
        <DownloadGlyph />
        {exporting ? 'Exporting…' : 'Export CSV'}
      </button>
      {error && (
        <p className="ex-note ex-note--error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
