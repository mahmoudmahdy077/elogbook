import { createServerSupabase } from '@/lib/supabase/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import ClientCaseForm from '@/components/ClientCaseForm';

export default async function NewCasePage({ params, searchParams }: { params: Promise<{ tenant: string }>, searchParams: Promise<{ duplicateFrom?: string; repeatLast?: string }> }) {
  const { tenant: tenantSlug } = await params;
  const { duplicateFrom, repeatLast } = await searchParams;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, tenant_id, role, tenants!inner(slug, tenant_type)')
    .eq('user_id', user.id)
    .single();

  if (!profile) redirect('/login');

  const tenant = profile.tenants as unknown as { slug: string; tenant_type: string };
  if (!tenant || tenant.slug !== tenantSlug) redirect('/login');

  const CASE_CREATE_ROLES = ['resident', 'supervisor'];
  if (!CASE_CREATE_ROLES.includes(profile.role)) {
    redirect(`/${tenantSlug}/cases`);
  }

  const { data: subscription } = await supabase
    .from('subscriptions')
    .select('status')
    .eq('tenant_id', profile.tenant_id)
    .maybeSingle();

  const isReadOnly = subscription?.status === 'past_due' || subscription?.status === 'unpaid';
  // SEC-002: residents' cases enter the approval queue ('pending'); supervisors+
  // may log pre-approved cases directly. The DB trigger enforces the same rule —
  // this keeps the UI consistent with what actually lands.
  const initialStatus = profile.role === 'resident' ? 'pending' : 'approved';

  // Check case quota
  const { data: quota } = await supabase
    .rpc('check_case_quota', { p_tenant_id: profile.tenant_id });
  const quotaInfo = quota?.[0];
  const isOverQuota = quotaInfo && !quotaInfo.allowed;

  if (isReadOnly) {
    return (
      <div className="cf-page">
        <header className="cf-head">
          <div>
            <h1>Log New Case</h1>
            <p className="cf-context">A new clinical entry for your logbook.</p>
          </div>
        </header>
        <div className="cf-note" role="status">
          <h2>Subscription renewal required</h2>
          <p>New case logging is temporarily disabled because your institution subscription has lapsed. Please renew to restore full access.</p>
        </div>
      </div>
    );
  }

  if (isOverQuota) {
    return (
      <div className="cf-page">
        <header className="cf-head">
          <div>
            <h1>Log New Case</h1>
            <p className="cf-context">A new clinical entry for your logbook.</p>
          </div>
        </header>
        <div className="cf-note cf-note--info" role="status">
          <h2>Upgrade to log more cases</h2>
          <p>You&apos;ve reached the limit of your current plan ({quotaInfo?.max_cases} cases).</p>
          <div>
            <Link href={`/${tenantSlug}/billing`} className="cf-btn cf-btn--primary">
              View upgrade options
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="cf-page">
      <header className="cf-head">
        <div>
          <h1>Log New Case</h1>
          <p className="cf-context">
            {duplicateFrom
              ? 'Prefilled from an existing case. Review each field before saving.'
              : repeatLast
                ? 'Prefilled from your last entry. Review each field before saving.'
                : 'A new clinical entry for your logbook.'}
          </p>
        </div>
        {!duplicateFrom && !repeatLast && (
          <Link href={`/${tenantSlug}/cases/new?repeatLast=true`} className="cf-btn">
            Repeat last entry
          </Link>
        )}
      </header>
      <ClientCaseForm
        tenantId={profile.tenant_id}
        tenantSlug={tenant.slug}
        initialStatus={initialStatus}
        duplicateCaseId={duplicateFrom}
        lastEntry={repeatLast === 'true'}
      />
    </div>
  );
}
