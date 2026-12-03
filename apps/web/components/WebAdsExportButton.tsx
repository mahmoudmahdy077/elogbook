'use client';

import { useState } from 'react';
import { DownloadGlyph, SpinnerGlyph } from './ExportGlyph';

/** ACGME WebADS XML export button (director+). Downloads the tenant-wide
 *  XML via the webads API route (proxies the webads-export edge function)
 *  with the report page's date-range filters applied. */
export default function WebAdsExportButton({
  tenantSlug,
  dateFrom,
  dateTo,
}: {
  tenantSlug: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      const res = await fetch(`/api/${tenantSlug}/reports/webads?${qs.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `webads-export-${tenantSlug}.xml`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'WebADS export failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="ex-action">
      <button
        type="button"
        onClick={() => void download()}
        disabled={loading}
        aria-busy={loading}
        className="ex-btn ex-btn--secondary"
      >
        {loading ? <SpinnerGlyph /> : <DownloadGlyph />}
        {loading ? 'Exporting…' : 'Export WebADS'}
      </button>
      {error && (
        <p className="ex-note ex-note--error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
