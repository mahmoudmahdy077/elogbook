import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { inviteExpiresAt } from '@/lib/invites';
import { MAX_BULK_INVITES, type BulkInviteFailure } from '@/lib/invites/bulk';
import { isEmailAddress, normalizeEmailAddress } from '@/lib/email-address';
import { getRequestOrigin } from '@/lib/site-url';

/**
 * POST /api/[tenant]/admin/invite
 *
 * Invites a member by email. The invite row is what `handle_new_user` reads to
 * place the account in this tenant with the right role, so the old flow's
 * second `profiles.insert` (which hit the user_id unique constraint) is gone.
 *
 * Bulk import sends one request per chunk of addresses (`emails` array) so the
 * batch admits the same single-invite rules and rate-limit budget instead of
 * burning one rate-limit token per address.
 *
 * Delivery uses Supabase Auth's built-in invite mail. If the deployment has no
 * SMTP configured, Supabase returns an error and we surface it instead of
 * claiming success.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > 64 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 });

  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const { tenant: tenantSlug } = await params;

  const { allowed, retryAfter } = await checkRateLimit(`invite:${tenantSlug}`);
  if (!allowed) return rateLimitResponse(retryAfter);

  const supabase = await createServerSupabase();
  const auth = await requireTenantAdmin(supabase, tenantSlug);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const profile = auth.profile;
  const user = auth.user;

  let body: {
    email?: string;
    full_name?: string;
    role?: string;
    specialty?: string;
    emails?: Array<{ email?: string; full_name?: string } | string>;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const inviteRole = body.role ?? 'resident';

  // director+ profiles cannot be created until the account has a verified MFA
  // factor (trg_enforce_mfa), so those roles are promoted after enrolment.
  const validRoles = ['resident', 'supervisor'];
  if (!validRoles.includes(inviteRole)) {
    return NextResponse.json(
      { error: 'Directors are promoted after MFA enrolment. Invite as supervisor, then change the role.' },
      { status: 400 },
    );
  }

  const adminClient = createServiceRoleClient();
  const expiresAt = inviteExpiresAt();
  const siteUrl = getRequestOrigin(request);

  async function inviteOne(
    email: string,
    full_name: string,
    specialty: string | null,
  ): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
    // Only the newest pending invite for an address may bind a later signup.
    // Superseding (rather than deleting) keeps the admin's history truthful.
    const { error: supersedeError } = await adminClient
      .from('tenant_invites')
      .update({ status: 'expired' })
      .eq('tenant_id', profile.tenant_id)
      .eq('email', email)
      .eq('status', 'pending');
    if (supersedeError) {
      console.error('[invite] could not supersede older pending invites:', supersedeError.message);
    }

    const { error: inviteRowError } = await adminClient.from('tenant_invites').insert({
      tenant_id: profile.tenant_id,
      email,
      role: inviteRole,
      invited_by: user.id,
      status: 'pending',
      expires_at: expiresAt.toISOString(),
    });

    if (inviteRowError) {
      return { ok: false, error: inviteRowError.message, status: 500 };
    }

    const { data: invited, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(email, {
      data: { full_name, specialty, role: inviteRole },
      redirectTo: `${siteUrl}/auth/callback?next=/onboarding`,
    });

    if (inviteError) {
      // Roll the invite row back so a failed send does not leave a dangling
      // pending invite that would silently bind a future signup.
      await adminClient.from('tenant_invites').delete().eq('tenant_id', profile.tenant_id).eq('email', email).eq('status', 'pending');
      return {
        ok: false,
        error: `Invitation email could not be sent: ${inviteError.message}`,
        status: 502,
      };
    }

    // audit_logs.resource_id is NOT NULL before 20261126000600; passing null
    // made this insert fail with 23502 while the error was ignored, so the
    // invitation left no audit row. Prefer the invited account's id.
    const { error: auditError } = await adminClient.from('audit_logs').insert({
      tenant_id: profile.tenant_id,
      user_id: user.id,
      action: 'invite_user',
      resource_type: 'profiles',
      resource_id: invited?.user?.id ?? user.id,
      changes: { email, full_name, role: inviteRole },
    });
    if (auditError) {
      console.error('[audit] invite_user audit write failed:', auditError.message);
    }

    return { ok: true };
  }

  if (Array.isArray(body.emails)) {
    if (body.emails.length === 0 || body.emails.length > MAX_BULK_INVITES) {
      return NextResponse.json(
        { error: `emails must contain between 1 and ${MAX_BULK_INVITES} entries` },
        { status: 400 },
      );
    }
    const specialty = (body.specialty ?? '').trim().slice(0, 120) || null;
    const invited: string[] = [];
    const failed: BulkInviteFailure[] = [];
    const seen = new Set<string>();

    for (const rawEntry of body.emails) {
      const entry = typeof rawEntry === 'string' ? { email: rawEntry } : rawEntry;
      const rawEmail = typeof entry?.email === 'string' ? entry.email : '';
      const email = normalizeEmailAddress(rawEmail);
      if (!isEmailAddress(email)) {
        failed.push({ email: rawEmail, error: 'A valid email address is required.' });
        continue;
      }
      if (seen.has(email)) {
        failed.push({ email, error: 'Duplicate address in this batch.' });
        continue;
      }
      seen.add(email);
      const enteredName = typeof entry?.full_name === 'string' ? entry.full_name : '';
      const full_name = enteredName.trim().slice(0, 200) || email.split('@')[0];
      const result = await inviteOne(email, full_name, specialty);
      if (result.ok) invited.push(email);
      else failed.push({ email, error: result.error });
    }

    return NextResponse.json({
      success: invited.length > 0,
      invited,
      failed,
      message: `Invited ${invited.length} of ${invited.length + failed.length} users`,
    });
  }

  const email = normalizeEmailAddress(body.email ?? '');
  const full_name = (body.full_name ?? '').trim().slice(0, 200);
  const specialty = (body.specialty ?? '').trim().slice(0, 120) || null;

  if (!isEmailAddress(email) || !full_name) {
    return NextResponse.json({ error: 'A valid email and full name are required.' }, { status: 400 });
  }

  const result = await inviteOne(email, full_name, specialty);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json({ success: true, message: `Invitation sent to ${email}` });
}
