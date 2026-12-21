'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import QuickAddWrapper from '@/components/QuickAddWrapper';
import EmptyState from '@/components/EmptyState';
import AIInsightsPanel from '@/components/AIInsightsPanel';
import { useSubscriptionStatus } from '@/components/SubscriptionStatusProvider';
import { StatusBadge } from '@elogbook/shared/components/web';

type Role = 'resident' | 'supervisor' | 'director' | 'institution_admin' | 'admin';
type CaseStatus = 'draft' | 'pending' | 'approved' | 'rejected';

interface Stats {
  draft: number;
  pending: number;
  approved: number;
  rejected: number;
}

interface RecentCase {
  id: string;
  case_date: string;
  status: CaseStatus;
  template_name: string;
  template_specialty: string;
}

interface GoalSummary {
  id: string;
  title: string;
  current: number;
  target: number;
  deadline: string;
  specialty: string | null;
}

interface ResidentSummary {
  id: string;
  full_name: string;
  specialty: string | null;
  total_cases: number;
  approved: number;
}

interface ViolationRow {
  resident_id?: string;
  week_start: string;
  total_hours: number;
}

interface DashboardData {
  profile: { id: string; role: Role; full_name: string; specialty: string | null; tenant_id: string };
  tenantSlug: string;
  stats: Stats;
  recentCases: RecentCase[];
  goals: GoalSummary[];
  residents: ResidentSummary[];
  pendingApprovals: number;
  totalResidents: number;
  tenantType: 'individual' | 'institution';
  tenantName?: string;
  residentViolations?: ViolationRow[];
  directorViolations?: ViolationRow[];
  planSlug?: string;
}

function formatRelativeDate(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function Dashboard({ data }: { data: DashboardData }) {
  const { profile, tenantSlug, stats, recentCases, goals, residents, pendingApprovals, totalResidents, tenantType, tenantName, residentViolations = [], directorViolations = [] } = data;
  const role = profile.role;
  const totalCases = stats.draft + stats.pending + stats.approved + stats.rejected;
  const { isReadOnly } = useSubscriptionStatus();
  const router = useRouter();

  const roleDashboardLabel: Record<string, string> = {
    director: 'Program Director Dashboard',
    institution_admin: 'Institution Admin Dashboard',
    admin: 'Platform Admin Dashboard',
    supervisor: 'Supervisor Dashboard',
  };
  const contextLine = [
    profile.specialty || (role === 'resident' ? 'Resident' : null),
    tenantType === 'individual'
      ? 'Individual Account'
      : role === 'resident'
        ? tenantName ?? 'Resident'
        : roleDashboardLabel[role] ?? 'Dashboard',
  ].filter(Boolean);

  return (
    <div className="dash">
      <div className="dash-quick">
        <QuickAddWrapper tenantSlug={tenantSlug} />
      </div>

      <header className="dash-head">
        <div>
          <h1>Welcome, {profile.full_name.split(' ')[0]}</h1>
          <p className="dash-context">{contextLine.join(', ')}</p>
        </div>
        {role === 'resident' && (
          isReadOnly ? (
            <span className="dash-action dash-action--muted" aria-disabled="true">
              Logging disabled, renew subscription
            </span>
          ) : (
            <Link href={`/${tenantSlug}/cases/new`} className="dash-action">
              <svg width="15" height="15" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M10.75 4.75a.75.75 0 00-1.5 0v4.5h-4.5a.75.75 0 000 1.5h4.5v4.5a.75.75 0 001.5 0v-4.5h4.5a.75.75 0 000-1.5h-4.5v-4.5z"/></svg>
              Log New Case
            </Link>
          )
        )}
      </header>

      <div className="dash-stats">
        <div className="dash-stat dash-stat--draft">
          <span className="dash-stat__label">Draft</span>
          <span className="dash-stat__value">{stats.draft}</span>
          <span className="dash-stat__bar" aria-hidden="true" />
        </div>
        <div className="dash-stat dash-stat--pending">
          <span className="dash-stat__label">Pending</span>
          <span className="dash-stat__value">{stats.pending}</span>
          <span className="dash-stat__bar" aria-hidden="true" />
        </div>
        <div className="dash-stat dash-stat--approved">
          <span className="dash-stat__label">Approved</span>
          <span className="dash-stat__value">{stats.approved}</span>
          <span className="dash-stat__bar" aria-hidden="true" />
        </div>
        <div className="dash-stat dash-stat--rejected">
          <span className="dash-stat__label">Rejected</span>
          <span className="dash-stat__value">{stats.rejected}</span>
          <span className="dash-stat__bar" aria-hidden="true" />
        </div>
      </div>

      {(residentViolations.length > 0 || directorViolations.length > 0) && (
        <div className="dash-alert">
          <svg className="dash-alert__icon" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fillRule="evenodd" d="M8.485 2.495a.75.75 0 01.683.405l6.5 12.5a.75.75 0 01-1.268.76l-5.5-10.642-5.5 10.642a.75.75 0 01-1.268-.76l6.5-12.5a.75.75 0 01.683-.405z" clipRule="evenodd" />
          </svg>
          <div>
            <h2 className="dash-alert__title">Duty Hour Violations</h2>
            {profile.role === 'resident' && (
              <div className="dash-alert__lines">
                {residentViolations.map((v) => (
                  <p key={v.week_start} className="dash-alert__line">
                    Week of {formatRelativeDate(v.week_start)}: <strong>{v.total_hours}</strong> hours
                  </p>
                ))}
              </div>
            )}
            {(profile.role === 'director' || profile.role === 'institution_admin' || profile.role === 'admin') && (
              <div className="dash-alert__lines">
                {directorViolations.map((v) => (
                  <p key={`${v.resident_id}-${v.week_start}`} className="dash-alert__line">
                    {residents.find((r) => r.id === v.resident_id)?.full_name ?? 'Unknown'}, week of {formatRelativeDate(v.week_start)}: <strong>{v.total_hours}</strong> hours
                  </p>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {data.planSlug === 'free' && totalCases >= 18 && totalCases < 20 && (
        <div className="dash-alert">
          <div>
            <p className="dash-alert__title">You&apos;re approaching your free limit ({totalCases}/20 cases)</p>
            <p className="dash-alert__line">Upgrade for unlimited case logging and AI-powered insights.</p>
            <Link href={`/${tenantSlug}/billing`} className="dash-link">
              View upgrade options
            </Link>
          </div>
        </div>
      )}

      <div className="dash-grid">
        <section className="dash-section">
          <div className="dash-section__head">
            <h2>Recent Cases</h2>
            {recentCases.length > 0 && (
              <Link href={`/${tenantSlug}/cases`} className="dash-link">View All</Link>
            )}
          </div>
          {recentCases.length === 0 ? (
            <EmptyState
              variant="plain"
              title="No cases logged yet"
              description="Start building your logbook by recording your first clinical case."
              action={{ label: 'Log your first case', href: `/${tenantSlug}/cases/new` }}
            />
          ) : (
            <div className="dash-rows">
              {recentCases.map((c) => (
                <div key={c.id} className="dash-row">
                  <Link href={`/${tenantSlug}/cases/${c.id}`} className="dash-row__main">
                    <span className="dash-row__title">{c.template_specialty}, {c.template_name}</span>
                    <span className="dash-row__meta">{formatRelativeDate(c.case_date)}</span>
                  </Link>
                  <div className="dash-row__end">
                    <StatusBadge status={c.status} size="sm" />
                    <button
                      onClick={() => router.push(`/${tenantSlug}/cases/new?duplicateFrom=${c.id}`)}
                      className="dash-duplicate"
                    >
                      Duplicate
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="dash-section">
          {role === 'resident' && (
            <>
              <div className="dash-section__head">
                <h2>Goal Progress</h2>
                {goals.length > 0 && (
                  <Link href={`/${tenantSlug}/goals`} className="dash-link">All Goals</Link>
                )}
              </div>
              {goals.length === 0 ? (
                <EmptyState
                  variant="plain"
                  title="No goals assigned yet"
                  description="Goals track your progress toward accreditation milestones."
                  action={{ label: 'View goals', href: `/${tenantSlug}/goals` }}
                />
              ) : (
                <div className="dash-goals">
                  {goals.map((g) => (
                    <div key={g.id} className="dash-goal">
                      <div className="dash-goal__line">
                        <span className="dash-goal__title">{g.title}</span>
                        <span className="dash-goal__count">{g.current} / {g.target}</span>
                      </div>
                      <div className="dash-bar" role="progressbar" aria-label={g.title} aria-valuenow={g.current} aria-valuemin={0} aria-valuemax={g.target}>
                        <div
                          className="dash-bar__fill"
                          style={{ transform: `scaleX(${g.target > 0 ? Math.min(g.current / g.target, 1) : 0})` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {(role === 'supervisor' || role === 'director' || role === 'institution_admin' || role === 'admin') && (
            <>
              <div className="dash-section__head">
                <h2>Pending Approvals</h2>
                {pendingApprovals > 0 && (
                  <Link href={`/${tenantSlug}/approvals`} className="dash-link">Review All</Link>
                )}
              </div>
              {pendingApprovals === 0 ? (
                <EmptyState variant="plain" title="All caught up" description="No cases are currently awaiting your review." />
              ) : (
                <div className="dash-rows">
                  <div className="dash-row">
                    <div className="dash-row__main">
                      <span className="dash-goal__count" style={{ fontSize: '1.5rem' }}>{pendingApprovals}</span>
                      <span className="dash-row__meta">Cases awaiting review, review and approve or reject</span>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {(role === 'director' || role === 'institution_admin' || role === 'admin') && tenantType === 'institution' && (
            <>
              <div className="dash-section__head" style={{ marginTop: 'var(--dash-space-lg)' }}>
                <h3 style={{ margin: 0, fontSize: '0.9375rem', fontWeight: 600 }}>Resident Overview</h3>
                <span className="dash-row__meta">{totalResidents} residents</span>
              </div>
              <div className="dash-rows">
                {residents.slice(0, 8).map((r) => (
                  <div key={r.id} className="dash-row">
                    <div className="dash-row__main">
                      <span className="dash-row__title">{r.full_name} <span className="dash-row__meta">{r.specialty || ''}</span></span>
                    </div>
                    <span className="dash-row__meta">{r.approved}/{r.total_cases}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      {profile.role === 'resident' && (
        <AIInsightsPanel tenantId={profile.tenant_id} residentId={profile.id} />
      )}

      <nav className="dash-links" aria-label="Quick links">
        <Link href={`/${tenantSlug}/cases`} className="dash-link-card">
          <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fillRule="evenodd" d="M2 3.5A1.5 1.5 0 013.5 2h1.148a1.5 1.5 0 011.317.727L6.5 3.5h7A2.5 2.5 0 0116 6v.003a.75.75 0 11-1.5 0V6a1 1 0 00-1-1h-7l-.535-1.023A.375.375 0 005.648 3.5H3.5a.375.375 0 00-.375.375V16.5a.75.75 0 01-1.5 0V3.5z"/>
          </svg>
          <span>Cases</span>
        </Link>
        {role !== 'resident' && (
          <Link href={`/${tenantSlug}/approvals`} className="dash-link-card">
            <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"/>
            </svg>
            <span>Approvals</span>
          </Link>
        )}
        <Link href={`/${tenantSlug}/goals`} className="dash-link-card">
          <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"/>
          </svg>
          <span>Goals</span>
        </Link>
        <Link href={`/${tenantSlug}/reports`} className="dash-link-card">
          <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d="M15.5 2A1.5 1.5 0 0014 3.5v13a1.5 1.5 0 001.5 1.5h1a1.5 1.5 0 001.5-1.5v-13A1.5 1.5 0 0016.5 2h-1zM9.5 6A1.5 1.5 0 008 7.5v9A1.5 1.5 0 009.5 18h1a1.5 1.5 0 001.5-1.5v-9A1.5 1.5 0 0010.5 6h-1zM3.5 10A1.5 1.5 0 002 11.5v5A1.5 1.5 0 003.5 18h1A1.5 1.5 0 006 16.5v-5A1.5 1.5 0 004.5 10h-1z"/>
          </svg>
          <span>Reports</span>
        </Link>
      </nav>
    </div>
  );
}
