import { createServerSupabase } from '@/lib/supabase/server';
import { getAuthContext } from '@/lib/supabase/auth';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import ErrorDisplay from '@/components/ErrorDisplay';
import WebAdsExportButton from '@/components/WebAdsExportButton';
import GapAnalysisRunner from '@/components/GapAnalysisRunner';
import { DownloadGlyph } from '@/components/ExportGlyph';

export default async function ReportsPage({ params, searchParams }: { params: Promise<{ tenant: string }>; searchParams: Promise<{ date_from?: string; date_to?: string }> }) {
  const { tenant: tenantSlug } = await params;
  const { date_from, date_to } = await searchParams;
  const auth = await getAuthContext();
  if (auth.tenant.slug !== tenantSlug) redirect('/login');
  const supabase = await createServerSupabase();
  const tenantId = auth.tenant.id;
  const isResident = auth.profile.role === 'resident';
  const isDirectorPlus = ['supervisor', 'director', 'institution_admin', 'admin'].includes(auth.profile.role);

  const { data: reportData, error: reportError } = await supabase.rpc('get_report_counts', {
    p_tenant_id: tenantId,
    p_date_from: date_from ?? '',
    p_date_to: date_to ?? '',
  });

  if (reportError) return <ErrorDisplay message={reportError.message} />;

  // Residents list for the gap-analysis runner (director+ only)
  let residentOptions: { id: string; full_name: string }[] = [];
  if (isDirectorPlus) {
    const { data: residentRows } = await supabase
      .from('profiles')
      .select('id, full_name')
      .eq('tenant_id', tenantId)
      .eq('role', 'resident')
      .order('full_name');
    residentOptions = residentRows ?? [];
  }

  const rpc = reportData as unknown as {
    status_counts: Record<string, number>;
    specialty_counts: Record<string, number>;
    eval_averages: { clinical: number; prof: number; proc: number };
    eval_count: number;
  };

  const statusCounts: Record<string, number> = {
    draft: rpc.status_counts?.draft ?? 0,
    pending: rpc.status_counts?.pending ?? 0,
    approved: rpc.status_counts?.approved ?? 0,
    rejected: rpc.status_counts?.rejected ?? 0,
  };
  const totalCount = statusCounts.draft + statusCounts.pending + statusCounts.approved + statusCounts.rejected;
  const approvedCount = statusCounts.approved;
  const pendingCount = statusCounts.pending;
  const draftCount = statusCounts.draft;
  const specialtyCounts: Record<string, number> = rpc.specialty_counts ?? {};

  const evalStats = {
    clinical: Number(rpc.eval_averages?.clinical ?? 0).toFixed(1),
    prof: Number(rpc.eval_averages?.prof ?? 0).toFixed(1),
    proc: Number(rpc.eval_averages?.proc ?? 0).toFixed(1),
  };

  const maxSpecialty = Math.max(1, ...Object.values(specialtyCounts));
  const evalCount = rpc.eval_count ?? 0;

  const statusTone: Record<string, string> = {
    approved: 'var(--color-fg-approved)',
    pending: 'var(--color-fg-warning)',
    draft: 'var(--color-default-700)',
    rejected: 'var(--color-rejected)',
  };

  const statusLabels: Record<string, string> = {
    approved: 'Approved',
    pending: 'Pending',
    draft: 'Drafts',
    rejected: 'Rejected',
  };

  return (
    <div className="br-page">
      <div className="br-head">
        <div>
          <h1>Reports &amp; analytics</h1>
          <p>
            {isResident
              ? 'Your case statistics, specialty distribution and evaluation summaries.'
              : 'Case statistics, specialty distribution and evaluation summaries for this institution.'}
          </p>
        </div>
        <div className="ex-toolbar">
          <form method="GET" className="ex-filter">
            <input
              type="date"
              aria-label="From date"
              name="date_from"
              defaultValue={date_from || ''}
              className="br-field"
            />
            <span className="br-sep">to</span>
            <input
              type="date"
              aria-label="To date"
              name="date_to"
              defaultValue={date_to || ''}
              className="br-field"
            />
            <button type="submit" className="ex-btn ex-btn--secondary">Filter</button>
          </form>
          <span className="ex-divider" aria-hidden="true" />
          <div className="ex-actions">
            <Link href={`/api/${tenantSlug}/export-pdf`} className="ex-btn ex-btn--primary">
              <DownloadGlyph />
              Export PDF
            </Link>
            {isDirectorPlus && (
              <WebAdsExportButton tenantSlug={tenantSlug} dateFrom={date_from} dateTo={date_to} />
            )}
          </div>
        </div>
      </div>

      <section className="br-sheet" aria-label="Case counts">
        <div className="br-figures">
          <div className="br-figure">
            <p className="br-figure__value">{totalCount ?? 0}</p>
            <p className="br-figure__label">Total cases</p>
          </div>
          <div className="br-figure">
            <p className="br-figure__value" style={{ color: 'var(--color-fg-success)' }}>{approvedCount ?? 0}</p>
            <p className="br-figure__label">Approved</p>
          </div>
          <div className="br-figure">
            <p className="br-figure__value" style={{ color: 'var(--color-fg-warning)' }}>{pendingCount ?? 0}</p>
            <p className="br-figure__label">Pending</p>
          </div>
          <div className="br-figure">
            <p className="br-figure__value" style={{ color: 'var(--br-quiet)' }}>{draftCount ?? 0}</p>
            <p className="br-figure__label">Drafts</p>
          </div>
        </div>
      </section>

      {isDirectorPlus && <GapAnalysisRunner tenantSlug={tenantSlug} residents={residentOptions} />}

      <div className="br-grid-2">
        <section className="br-sheet" aria-labelledby="br-specialty-title">
          <div className="br-head" style={{ borderBottom: 'none', paddingBottom: 0 }}>
            <div>
              <h2 id="br-specialty-title" className="br-section-title">Cases by specialty</h2>
            </div>
            {isDirectorPlus && (
              <Link
                href={`/api/${tenantSlug}/reports/specialty.csv?date_from=${date_from || ''}&date_to=${date_to || ''}`}
                className="ex-link"
              >
                <DownloadGlyph />
                Export CSV
              </Link>
            )}
          </div>
          {Object.keys(specialtyCounts).length === 0 ? (
            <p className="br-empty o-empty--inline">No cases logged yet.</p>
          ) : (
            <div className="br-bars">
              {Object.entries(specialtyCounts)
                .sort(([, a], [, b]) => b - a)
                .map(([specialty, count]) => (
                  <div key={specialty}>
                    <div className="br-bar-row__head">
                      <span className="br-bar-row__name">{specialty}</span>
                      <span className="br-bar-row__value">{count}</span>
                    </div>
                    <div className="br-bar">
                      <div
                        className="br-bar__fill"
                        style={{ width: `${(count / maxSpecialty) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>

        <section className="br-sheet" aria-labelledby="br-status-title">
          <div className="br-head" style={{ borderBottom: 'none', paddingBottom: 0 }}>
            <div>
              <h2 id="br-status-title" className="br-section-title">Status distribution</h2>
            </div>
            {isDirectorPlus && (
              <Link
                href={`/api/${tenantSlug}/reports/status.csv?date_from=${date_from || ''}&date_to=${date_to || ''}`}
                className="ex-link"
              >
                <DownloadGlyph />
                Export CSV
              </Link>
            )}
          </div>
          {totalCount === 0 ? (
            <p className="br-empty o-empty--inline">No cases logged yet.</p>
          ) : (
            <>
              <div
                className="br-dist"
                role="img"
                aria-label={Object.entries(statusCounts)
                  .map(([status, count]) => `${statusLabels[status]} ${count}`)
                  .join(', ')}
              >
                {Object.entries(statusCounts).map(([status, count]) => (
                  count > 0 ? (
                    <div
                      key={status}
                      className="br-dist__seg"
                      style={{ width: `${(count / totalCount) * 100}%`, backgroundColor: statusTone[status] }}
                    />
                  ) : null
                ))}
              </div>
              <div className="br-legend">
                {Object.entries(statusCounts).map(([status, count]) => (
                  <div key={status} className="br-legend__item">
                    <span className="br-legend__key">
                      <span className="br-swatch" style={{ backgroundColor: statusTone[status] }} aria-hidden="true" />
                      {statusLabels[status]}
                    </span>
                    <span className="br-legend__value">{count}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      {!isResident && (
        <section className="br-sheet" aria-labelledby="br-evals-title">
          <div className="br-head" style={{ borderBottom: 'none', paddingBottom: 0 }}>
            <div>
              <h2 id="br-evals-title" className="br-section-title">Evaluation averages</h2>
            </div>
            <Link
              href={`/api/${tenantSlug}/reports/evaluations.csv?date_from=${date_from || ''}&date_to=${date_to || ''}`}
              className="ex-link"
            >
              <DownloadGlyph />
              Export CSV
            </Link>
          </div>
          {evalCount === 0 ? (
            <p className="br-empty o-empty--inline">No evaluations recorded yet.</p>
          ) : (
            <div className="br-evals">
              <div className="br-figure">
                <p className="br-figure__value">{evalStats.clinical}</p>
                <p className="br-figure__label">Clinical skills</p>
              </div>
              <div className="br-figure">
                <p className="br-figure__value">{evalStats.prof}</p>
                <p className="br-figure__label">Professionalism</p>
              </div>
              <div className="br-figure">
                <p className="br-figure__value">{evalStats.proc}</p>
                <p className="br-figure__label">Procedures</p>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
