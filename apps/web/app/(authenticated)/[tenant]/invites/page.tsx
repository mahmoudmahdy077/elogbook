import { getAuthContext } from '@/lib/supabase/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import InviteMentor from '@/components/InviteMentor';
import RegistrationLink from '@/components/RegistrationLink';
import { getServerOrigin } from '@/lib/site-url';

export default async function InvitesPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant: tenantSlug } = await params;
  const auth = await getAuthContext();

  if (auth.tenant.slug !== tenantSlug) redirect('/login');

  // Invite management is an institution_admin/admin function (matches the
  // API route's role gate); other roles were seeing a permanently-empty list.
  if (!['institution_admin', 'admin'].includes(auth.profile.role)) {
    redirect(`/${tenantSlug}/dashboard`);
  }

  const supabase = await createServerSupabase();

  // Get pending invites for this tenant
  const { data: invites, error: invitesError } = await supabase
    .from('tenant_invites')
    .select('*')
    .eq('tenant_id', auth.tenant.id)
    .order('created_at', { ascending: false });

  // Get registration link
  const origin = await getServerOrigin();
  const regLink = `${origin}/signup?tenant=${tenantSlug}`;

  return (
    <div className="ap-screen">
      <div className="ap-head">
        <div>
          <h1>Invites</h1>
          <p>
            Bring people into {auth.tenant.name}. An invitation creates a pending account; the
            person sets their own password from the email.
          </p>
        </div>
      </div>

      <section className="ap-panel" aria-labelledby="ap-registration-title">
        <div className="ap-panel-head">
          <h2 id="ap-registration-title">Registration link</h2>
          <p>Share this with residents and programme directors to register directly into your institution.</p>
        </div>
        <RegistrationLink link={regLink} />
      </section>

      <InviteMentor tenantSlug={tenantSlug} />

      <section className="ap-panel" aria-labelledby="ap-pending-title">
        <div className="ap-panel-head">
          <h2 id="ap-pending-title">Pending invites</h2>
          <p>
            {invitesError
              ? 'The invitation list could not be loaded.'
              : invites && invites.length > 0
                ? `${invites.length} ${invites.length === 1 ? 'invitation' : 'invitations'} sent from this institution.`
                : 'Invitations you send appear here until the person registers.'}
          </p>
        </div>
        {invitesError ? (
          <div className="ap-notice ap-notice--error" role="alert">
            {invitesError.message}
          </div>
        ) : invites && invites.length > 0 ? (
          <ul className="ap-invite-list">
            {invites.map((invite: { id: string; email: string; role: string; status: string; created_at: string }) => (
              <li key={invite.id} className="ap-invite">
                <div className="ap-invite__main">
                  <p className="ap-invite__email">{invite.email}</p>
                  <p className="ap-invite__meta">
                    {invite.role}
                    <span className="ap-invite__sep" aria-hidden="true" />
                    Invited {new Date(invite.created_at).toLocaleDateString()}
                  </p>
                </div>
                <span className={`ap-chip ap-chip--${invite.status === 'pending' ? 'pending' : invite.status === 'accepted' ? 'active' : 'off'}`}>
                  {invite.status}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="ap-empty">
            <p className="ap-empty__title">No invitations yet</p>
            <p className="ap-empty__body">Send the first invitation above, or copy the registration link.</p>
          </div>
        )}
      </section>
    </div>
  );
}
