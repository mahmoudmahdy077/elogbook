import { getAuthContext } from '@/lib/supabase/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import ErrorDisplay from '@/components/ErrorDisplay';
import EmptyState from '@/components/EmptyState';
import CaseFilters from '@/components/CaseFilters';
import QuickAddWrapper from '@/components/QuickAddWrapper';
import CaseImportButton from '@/components/CaseImportButton';
import ExportCsvButton from '@/components/ExportCsvButton';
import { maskCaseRowsForExport } from '@/lib/cases-csv';
import { StatusBadge } from '@elogbook/shared/components/web';
import type { StatusVariant } from '@elogbook/shared/components/web';
import { maskMrn } from '@/lib/phi-mask';

type CaseEntryRow = {
  id: string;
  case_date: string;
  patient_mrn: string | null;
  status: string;
  resident_id: string;
  case_templates: { name: string; specialty: string } | { name: string; specialty: string }[];
};

const PAGE_SIZE = 20;

function statusToVariant(status: string): StatusVariant {
  if (status === 'draft' || status === 'pending' || status === 'approved' || status === 'rejected') {
    return status;
  }
  return 'draft';
}

function formatCaseDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export default async function CasesPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ page?: string; search?: string; status?: string | string[]; sort?: string }>;
}) {
  const { tenant: tenantSlug } = await params;
  const { page: pageStr, search: searchFilter, status: statusFilter, sort: sortFilter } = await searchParams;
  const page = Math.max(1, parseInt(pageStr || '1', 10) || 1);

  const auth = await getAuthContext();
  if (auth.tenant.slug !== tenantSlug) redirect('/login');

  const supabase = await createServerSupabase();
  const offset = (page - 1) * PAGE_SIZE;

  const statusList = statusFilter
    ? (Array.isArray(statusFilter) ? statusFilter : [statusFilter])
    : [];

  // U4.4: residents see only their own cases; supervisors+ see all
  const isResident = auth.profile.role === 'resident';

  let casesQuery = supabase
    .from('case_entries')
    .select('id, case_date, status, resident_id, case_templates!inner(name, specialty)', { count: 'exact' })
    .eq('tenant_id', auth.profile.tenant_id)
    .is('deleted_at', null);
  if (isResident) casesQuery = casesQuery.eq('resident_id', auth.profile.id);
  if (searchFilter) casesQuery = casesQuery.ilike('case_templates.name', `%${searchFilter}%`);
  if (statusList.length > 0) casesQuery = casesQuery.in('status', statusList);
  let orderColumn = 'created_at';
  let orderAsc = false;
  if (sortFilter === 'date_asc') orderAsc = true;
  else if (sortFilter === 'status_asc') { orderColumn = 'status'; orderAsc = true; }
  else if (sortFilter === 'status_desc') { orderColumn = 'status'; }
  const { data: rawEntries, error, count } = await casesQuery
    .order(orderColumn, { ascending: orderAsc })
    .range(offset, offset + PAGE_SIZE - 1);

  if (error) {
    return (
      <div className="case-page">
        <h1 className="case-head">My Cases</h1>
        <ErrorDisplay message={error.message} />
      </div>
    );
  }

  // Raw patient_mrn is not readable by authenticated; fetch masked display
  // values through the tenant-scoped SECURITY DEFINER RPC.
  const phiById = new Map<string, { mrn_masked: string | null; has_phi: boolean }>();
  if (rawEntries && rawEntries.length > 0) {
    const { data: phiRows, error: phiError } = await supabase.rpc('get_case_phi_display', {
      p_case_ids: rawEntries.map((e: { id: string }) => e.id),
    });
    if (phiError) {
      return (
        <div className="case-page">
          <h1 className="case-head">My Cases</h1>
          <ErrorDisplay message={phiError.message} />
        </div>
      );
    }
    for (const row of (phiRows ?? []) as Array<{ entry_id: string; mrn_masked: string | null; has_phi: boolean }>) {
      phiById.set(row.entry_id, { mrn_masked: row.mrn_masked, has_phi: row.has_phi });
    }
  }
  const entries: CaseEntryRow[] = (rawEntries ?? []).map((entry: Omit<CaseEntryRow, 'patient_mrn'>) => {
    const phi = phiById.get(entry.id);
    return { ...entry, patient_mrn: phi?.has_phi ? phi.mrn_masked : null };
  });

  const totalPages = Math.ceil((count || 0) / PAGE_SIZE);
  // A de-identified tenant stores no MRN; do not ship a column of dashes.
  const showMrn = entries.some((e: CaseEntryRow) => Boolean(e.patient_mrn));

  return (
    <div className="case-page">
      <div className="case-quickadd">
        <QuickAddWrapper tenantSlug={tenantSlug} />
      </div>

      <header className="case-head">
        <div>
          <h1>My Cases</h1>
          <p className="case-context">
            {count ?? 0} case{(count ?? 0) !== 1 ? 's' : ''} logged
          </p>
        </div>
        <div className="case-actions">
          {isResident && (
            <CaseImportButton tenantId={auth.profile.tenant_id} residentId={auth.profile.id} />
          )}
          {entries && entries.length > 0 && (
            <ExportCsvButton entries={maskCaseRowsForExport(entries)} />
          )}
          <Link href={`/${tenantSlug}/cases/new`} className="case-btn case-btn--primary">
            <svg width="15" height="15" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M10.75 4.75a.75.75 0 00-1.5 0v4.5h-4.5a.75.75 0 000 1.5h4.5v4.5a.75.75 0 001.5 0v-4.5h4.5a.75.75 0 000-1.5h-4.5v-4.5z"/></svg>
            Log New Case
          </Link>
        </div>
      </header>

      <CaseFilters basePath={`/${tenantSlug}/cases`} />

      {(!entries || entries.length === 0) ? (
        <EmptyState
          title="No cases logged yet"
          description="Start building your logbook by recording your first clinical case."
          action={{
            label: 'Log your first case',
            href: `/${tenantSlug}/cases/new`,
          }}
        />
      ) : (
        <>
          <table className="case-table">
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col" className="case-col-date">Date</th>
                {showMrn && <th scope="col" className="case-col-mrn">MRN</th>}
                <th scope="col" className="case-col-status">Status</th>
                <th scope="col" className="case-col-actions"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry: CaseEntryRow) => {
                const template = Array.isArray(entry.case_templates) ? entry.case_templates[0] : entry.case_templates;
                return (
                  <tr key={entry.id}>
                    <td>
                      <Link href={`/${tenantSlug}/cases/${entry.id}`} className="case-row-title">
                        {template?.name ?? 'Case'}
                      </Link>
                      <span className="case-row-sub">{template?.specialty}</span>
                    </td>
                    <td>
                      <span className="case-date">{formatCaseDate(entry.case_date)}</span>
                    </td>
                    {showMrn && (
                      <td>
                        <span className="case-num">{maskMrn(entry.patient_mrn)}</span>
                      </td>
                    )}
                    <td>
                      <StatusBadge status={statusToVariant(entry.status)} size="sm" />
                    </td>
                    <td className="case-actions-cell">
                      <Link href={`/${tenantSlug}/cases/${entry.id}`} className="case-mini case-mini--view">
                        View
                      </Link>
                      {entry.resident_id === auth.profile.id && (entry.status === 'draft' || entry.status === 'rejected') && (
                        <Link href={`/${tenantSlug}/cases/${entry.id}/edit`} className="case-mini">
                          Edit
                        </Link>
                      )}
                      {entry.resident_id === auth.profile.id && (
                        <Link href={`/${tenantSlug}/cases/new?duplicateFrom=${entry.id}`} className="case-mini">
                          Duplicate
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="case-foot">
            <p>
              Page {page} of {Math.max(totalPages, 1)}
            </p>
            <div className="case-actions">
              {page > 1 && (
                <Link
                  href={`/${tenantSlug}/cases?page=${page - 1}${searchFilter ? `&search=${encodeURIComponent(searchFilter)}` : ''}${statusFilter ? `&status=${Array.isArray(statusFilter) ? statusFilter.map(s => encodeURIComponent(s)).join('&status=') : encodeURIComponent(statusFilter)}` : ''}${sortFilter && sortFilter !== 'date_desc' ? `&sort=${encodeURIComponent(sortFilter)}` : ''}`}
                  className="case-btn"
                >
                  Previous
                </Link>
              )}
              {page < totalPages && (
                <Link
                  href={`/${tenantSlug}/cases?page=${page + 1}${searchFilter ? `&search=${encodeURIComponent(searchFilter)}` : ''}${statusFilter ? `&status=${Array.isArray(statusFilter) ? statusFilter.map(s => encodeURIComponent(s)).join('&status=') : encodeURIComponent(statusFilter)}` : ''}${sortFilter && sortFilter !== 'date_desc' ? `&sort=${encodeURIComponent(sortFilter)}` : ''}`}
                  className="case-btn case-btn--primary"
                >
                  Next Page
                </Link>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
