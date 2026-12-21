import { getAuthContext, type UserRole } from '@/lib/supabase/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import ErrorDisplay from '@/components/ErrorDisplay';
import AuditExportUI from '@/components/AuditExportUI';
import { normalizeAuditDateRange } from '@/lib/audit/export-range';
import { parseAuditExportFilters } from '@/lib/audit/export-filters';
import { auditDatePresetRanges } from '@/lib/audit/date-presets';
import {
  AUDIT_PAGE_SIZE_OPTIONS,
  DEFAULT_AUDIT_PAGE_SIZE,
  parseAuditPageSize,
} from '@/lib/audit/page-size';

const ACTION_TYPES = [
  { value: '', label: 'All actions' },
  { value: 'create', label: 'Create' },
  { value: 'update', label: 'Update' },
  { value: 'delete', label: 'Delete' },
  { value: 'approve', label: 'Approve' },
  { value: 'reject', label: 'Reject' },
  { value: 'login', label: 'Login' },
  { value: 'sso_start', label: 'SSO start' },
  { value: 'audit_export', label: 'Audit export' },
  { value: 'data_retention_update', label: 'Retention update' },
];

const RESOURCE_TYPES = [
  { value: '', label: 'All tables' },
  { value: 'case_entries', label: 'Case entries' },
  { value: 'profiles', label: 'Profiles' },
  { value: 'tenants', label: 'Tenants' },
  { value: 'subscriptions', label: 'Subscriptions' },
  { value: 'consent_records', label: 'Consent records' },
  { value: 'audit', label: 'Audit' },
  { value: 'auth', label: 'Auth' },
];

const SUSPICIOUS_ACTIONS = [
  'login_failed',
  'role_change',
  'cross_tenant_access',
  'bulk_export',
  'audit_export',
  'sso_start',
];

interface AuditLogRow {
  id: string;
  created_at: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  user_id: string | null;
  ip_address: string | null;
}

interface TenantMember {
  user_id: string | null;
  full_name: string | null;
  role: string | null;
}

function isSuspicious(action: string): boolean {
  return SUSPICIOUS_ACTIONS.includes(action);
}

function withCurrentOption(
  options: Array<{ value: string; label: string }>,
  current: string | null,
): Array<{ value: string; label: string }> {
  if (!current || options.some((opt) => opt.value === current)) return options;
  return [...options, { value: current, label: `${current} (current filter)` }];
}

export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{
    page?: string;
    date_from?: string;
    date_to?: string;
    action_type?: string;
    resource_type?: string;
    user_id?: string;
    view?: 'all' | 'suspicious';
    per_page?: string;
    export?: 'csv' | 'json';
  }>;
}) {
  const { tenant: tenantSlug } = await params;
  const sp = await searchParams;
  const { page: pageStr, date_from, date_to, export: exportFormat } = sp;
  const page = Math.max(1, parseInt(pageStr || '1', 10) || 1);
  const pageSize = parseAuditPageSize(sp.per_page);
  const auth = await getAuthContext();

  if (auth.tenant.slug !== tenantSlug) redirect('/login');

  const allowedRoles: UserRole[] = ['director', 'institution_admin', 'admin'];
  if (!allowedRoles.includes(auth.profile.role)) {
    redirect(`/${tenantSlug}/dashboard`);
  }

  const dateRange = normalizeAuditDateRange(date_from, date_to, { from: 'date_from', to: 'date_to' });
  if (!dateRange.ok) {
    return (
      <div className="br-page">
        <div className="br-head">
          <div>
            <h1>Audit trail</h1>
            <p>Every recorded action in this institution, newest first.</p>
          </div>
        </div>
        <ErrorDisplay message={dateRange.error} />
      </div>
    );
  }

  const parsedFilters = parseAuditExportFilters({
    get: (name) => (sp as Record<string, string | undefined>)[name] ?? null,
  });
  if (!parsedFilters.ok) {
    return (
      <div className="br-page">
        <div className="br-head">
          <div>
            <h1>Audit trail</h1>
            <p>Every recorded action in this institution, newest first.</p>
          </div>
        </div>
        <ErrorDisplay message={parsedFilters.error} />
      </div>
    );
  }
  const filters = parsedFilters.filters;

  const supabase = await createServerSupabase();
  const offset = (page - 1) * pageSize;

  let query = supabase
    .from('audit_logs')
    .select('*', { count: 'exact' })
    .eq('tenant_id', auth.profile.tenant_id)
    .order('created_at', { ascending: false })
    .range(offset, offset + pageSize - 1);

  if (filters.actionType) {
    query = query.eq('action', filters.actionType);
  } else if (filters.view === 'suspicious') {
    query = query.in('action', SUSPICIOUS_ACTIONS);
  }
  if (filters.resourceType) {
    query = query.eq('resource_type', filters.resourceType);
  }
  if (filters.userId) {
    query = query.eq('user_id', filters.userId);
  }
  if (dateRange.fromIso) {
    query = query.gte('created_at', dateRange.fromIso);
  }
  if (dateRange.toIso) {
    query = query.lte('created_at', dateRange.toIso);
  }

  const { data: logs, error, count } = await query;

  if (error) {
    return (
      <div className="br-page">
        <div className="br-head">
          <div>
            <h1>Audit trail</h1>
            <p>Every recorded action in this institution, newest first.</p>
          </div>
        </div>
        <ErrorDisplay message={error.message} />
      </div>
    );
  }

  // Legacy export URL redirect — forward to the API route.
  if (exportFormat === 'csv' || exportFormat === 'json') {
    const apiParams = new URLSearchParams({
      format: exportFormat === 'json' ? 'csv' : exportFormat,
      ...(date_from ? { startDate: date_from } : {}),
      ...(date_to ? { endDate: date_to } : {}),
      ...(filters.actionType ? { action_type: filters.actionType } : {}),
      ...(filters.resourceType ? { resource_type: filters.resourceType } : {}),
      ...(filters.userId ? { user_id: filters.userId } : {}),
      ...(filters.view ? { view: filters.view } : {}),
    });
    redirect(`/api/${tenantSlug}/audit/export?${apiParams.toString()}`);
  }

  const totalPages = Math.ceil((count || 0) / pageSize);

  // Resolve actor ids to names for the table and the user filter. A failure
  // here must not break the audit page: fall back to short ids.
  const { data: memberData } = await supabase
    .from('profiles')
    .select('user_id, full_name, role')
    .eq('tenant_id', auth.profile.tenant_id)
    .order('full_name', { ascending: true })
    .limit(500);
  const members = ((memberData ?? []) as TenantMember[]).filter(
    (m) => typeof m.user_id === 'string' && m.user_id.length > 0,
  );
  const memberByUserId = new Map(members.map((m) => [m.user_id as string, m]));

  const formatUUID = (id: string | null) => {
    if (!id) return '—';
    return id.slice(-8);
  };

  const formatUser = (id: string | null) => {
    if (!id) return '—';
    const member = memberByUserId.get(id);
    if (member?.full_name?.trim()) return member.full_name.trim();
    return formatUUID(id);
  };

  // The filters without the view, so "All events" really leaves the suspicious view.
  const filterParams = new URLSearchParams();
  if (date_from) filterParams.set('date_from', date_from);
  if (date_to) filterParams.set('date_to', date_to);
  if (filters.actionType) filterParams.set('action_type', filters.actionType);
  if (filters.resourceType) filterParams.set('resource_type', filters.resourceType);
  if (filters.userId) filterParams.set('user_id', filters.userId);
  if (pageSize !== DEFAULT_AUDIT_PAGE_SIZE) filterParams.set('per_page', String(pageSize));

  const allHref = filterParams.toString()
    ? `/${tenantSlug}/audit?${filterParams.toString()}`
    : `/${tenantSlug}/audit`;

  const suspiciousParams = new URLSearchParams(filterParams);
  suspiciousParams.set('view', 'suspicious');
  const suspiciousHref = `/${tenantSlug}/audit?${suspiciousParams.toString()}`;

  const pageParams = new URLSearchParams(filterParams);
  if (filters.view) pageParams.set('view', filters.view);
  const pageSuffix = pageParams.toString() ? `&${pageParams.toString()}` : '';

  const isSuspiciousView = filters.view === 'suspicious';
  const hasActiveFilters = Boolean(
    date_from || date_to || filters.actionType || filters.resourceType || filters.userId || filters.view,
  );

  // Quick date presets override the current dates but keep every other active
  // filter and the current view.
  const presetBaseParams = new URLSearchParams();
  if (filters.actionType) presetBaseParams.set('action_type', filters.actionType);
  if (filters.resourceType) presetBaseParams.set('resource_type', filters.resourceType);
  if (filters.userId) presetBaseParams.set('user_id', filters.userId);
  if (filters.view) presetBaseParams.set('view', filters.view);
  if (pageSize !== DEFAULT_AUDIT_PAGE_SIZE) {
    presetBaseParams.set('per_page', String(pageSize));
  }
  const presetLinks = auditDatePresetRanges().map((preset) => {
    const params = new URLSearchParams(presetBaseParams);
    params.set('date_from', preset.from);
    params.set('date_to', preset.to);
    return { id: preset.id, label: preset.label, href: `/${tenantSlug}/audit?${params.toString()}` };
  });

  const perPageBaseParams = new URLSearchParams(filterParams);
  perPageBaseParams.delete('per_page');
  const perPageLinks = AUDIT_PAGE_SIZE_OPTIONS.map((size) => {
    const params = new URLSearchParams(perPageBaseParams);
    if (size !== DEFAULT_AUDIT_PAGE_SIZE) params.set('per_page', String(size));
    const query = params.toString();
    return { size, href: query ? `/${tenantSlug}/audit?${query}` : `/${tenantSlug}/audit` };
  });

  return (
    <div className="br-page">
      <div className="br-head">
        <div>
          <h1>Audit trail</h1>
          <p>Every recorded action in this institution, newest first.</p>
        </div>
        <nav className="ex-tabs" aria-label="Audit views">
          <Link
            href={allHref}
            className={'ex-tab' + (!isSuspiciousView ? ' ex-tab--current' : '')}
            aria-current={!isSuspiciousView ? 'page' : undefined}
          >
            All events
          </Link>
          <Link
            href={suspiciousHref}
            className={'ex-tab' + (isSuspiciousView ? ' ex-tab--current' : '')}
            aria-current={isSuspiciousView ? 'page' : undefined}
          >
            Suspicious activity
          </Link>
        </nav>
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs" aria-label="Quick date ranges">
        <span className="text-text-muted">Quick range (UTC):</span>
        {presetLinks.map((preset) => (
          <Link key={preset.id} href={preset.href} className="ex-btn ex-btn--secondary">
            {preset.label}
          </Link>
        ))}
      </div>

      <form className="ex-filters">
        <div className="ex-field">
          <label htmlFor="date_from">From</label>
          <input id="date_from" type="date" name="date_from" defaultValue={date_from || ''} className="br-field" />
        </div>
        <div className="ex-field">
          <label htmlFor="date_to">To</label>
          <input id="date_to" type="date" name="date_to" defaultValue={date_to || ''} className="br-field" />
        </div>
        <div className="ex-field">
          <label htmlFor="action_type">Action</label>
          <select id="action_type" name="action_type" defaultValue={filters.actionType || ''} className="br-field">
            {withCurrentOption(ACTION_TYPES, filters.actionType).map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
        <div className="ex-field">
          <label htmlFor="resource_type">Table</label>
          <select id="resource_type" name="resource_type" defaultValue={filters.resourceType || ''} className="br-field">
            {withCurrentOption(RESOURCE_TYPES, filters.resourceType).map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
        <div className="ex-field">
          <label htmlFor="user_id">User</label>
          <select id="user_id" name="user_id" defaultValue={filters.userId || ''} className="br-field">
            <option value="">All users</option>
            {members.map((m) => (
              <option key={m.user_id as string} value={m.user_id as string}>
                {m.full_name?.trim() || 'Unnamed user'}{m.role ? ` (${m.role})` : ''}
              </option>
            ))}
            {filters.userId && !memberByUserId.has(filters.userId) && (
              <option value={filters.userId}>Unknown user ({filters.userId.slice(-8)})</option>
            )}
          </select>
        </div>
        {filters.view && <input type="hidden" name="view" value={filters.view} />}
        {pageSize !== DEFAULT_AUDIT_PAGE_SIZE && (
          <input type="hidden" name="per_page" value={pageSize} />
        )}
        <div className="ex-filters__end">
          <button type="submit" className="ex-btn ex-btn--secondary">Filter</button>
          {hasActiveFilters && (
            <Link href={`/${tenantSlug}/audit`} className="ex-btn ex-btn--secondary">
              Clear filters
            </Link>
          )}
        </div>
      </form>

      <AuditExportUI
        tenantSlug={tenantSlug}
        dateFrom={date_from || ''}
        dateTo={date_to || ''}
        actionType={filters.actionType || ''}
        resourceType={filters.resourceType || ''}
        userId={filters.userId || ''}
        view={filters.view || ''}
      />

      {(!logs || logs.length === 0) ? (
        <p className="ex-note">No audit entries found.</p>
      ) : (
        <section className="br-sheet ex-table-sheet" aria-label="Audit log">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs" aria-label="Rows per page">
            <span className="text-text-muted">Rows per page:</span>
            {perPageLinks.map((option) => (
              <Link
                key={option.size}
                href={option.href}
                className={
                  'ex-btn ' + (option.size === pageSize ? 'ex-btn--primary' : 'ex-btn--secondary')
                }
                aria-current={option.size === pageSize ? 'true' : undefined}
              >
                {option.size}
              </Link>
            ))}
          </div>
          <div
            className="overflow-x-auto ex-scroll"
            tabIndex={0}
            role="region"
            aria-label="Audit log table, scrollable"
          >
            <table className="w-full text-sm ex-audit-table" aria-label="Audit logs table">
              <thead>
                <tr className="border-b border-divider text-left">
                  <th className="pb-3 font-semibold text-text-muted">Date</th>
                  <th className="pb-3 font-semibold text-text-muted">Action</th>
                  <th className="pb-3 font-semibold text-text-muted">Resource</th>
                  <th className="pb-3 font-semibold text-text-muted">User</th>
                  <th className="pb-3 font-semibold text-text-muted">IP</th>
                  <th className="pb-3 font-semibold text-text-muted">Flag</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log: AuditLogRow) => (
                  <tr key={log.id} className="border-b border-divider">
                    <td className="py-2.5 clinical-data" data-label="Date">{new Date(log.created_at).toLocaleString()}</td>
                    <td className="py-2.5" data-label="Action">{log.action}</td>
                    <td className="py-2.5 clinical-data" data-label="Resource">{log.resource_type} / {formatUUID(log.resource_id)}</td>
                    <td className="py-2.5 clinical-data" data-label="User" title={log.user_id || undefined}>{formatUser(log.user_id)}</td>
                    <td className="py-2.5" data-label="IP">{log.ip_address || '—'}</td>
                    <td className="py-2.5" data-label="Flag">
                      {isSuspicious(log.action) && (
                        <span className="ex-flag">suspicious</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="ex-pager">
              <p>Page {page} of {totalPages}</p>
              <div className="ex-actions">
                {page > 1 && (
                  <Link
                    href={`/${tenantSlug}/audit?page=${page - 1}${pageSuffix}`}
                    className="ex-btn ex-btn--secondary"
                  >
                    Previous
                  </Link>
                )}
                {page < totalPages && (
                  <Link
                    href={`/${tenantSlug}/audit?page=${page + 1}${pageSuffix}`}
                    className="ex-btn ex-btn--primary"
                  >
                    Next page
                  </Link>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
