import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import SCIManager from '@/components/SCIManager';
import ErrorDisplay from '@/components/ErrorDisplay';
import PlanFeatureUnavailable from '@/components/PlanFeatureUnavailable';
import { getActivePlanFeatures, isPlanFeatureEnabled } from '@/lib/plans/feature-entitlement';

export default async function AdminScimPage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: tenantSlug } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, tenant_id, tenants!inner(slug)')
    .eq('user_id', user.id)
    .single();

  if (!profile) redirect('/login');

  const tenant = profile.tenants as unknown as { slug: string };
  if (!tenant || tenant.slug !== tenantSlug) redirect('/login');

  if (!['director', 'institution_admin', 'admin'].includes(profile.role)) {
    redirect('/login');
  }

  // Plan gate: SCIM is an Institution Enterprise feature (same flag the API
  // route checks). Show an honest unavailable state on other plans.
  const planFeatures = await getActivePlanFeatures(supabase, profile.tenant_id);
  if (!isPlanFeatureEnabled(planFeatures, 'scim')) {
    return (
      <div>
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold">SCIM Provisioning</h1>
          <Link
            href={`/${tenantSlug}/admin`}
            className="text-sm text-fg-primary hover:underline"
          >
            ← Back to Admin
          </Link>
        </div>
        <PlanFeatureUnavailable tenantSlug={tenantSlug} featureLabel="SCIM Provisioning" />
      </div>
    );
  }

  // Fetch SCIM tokens using service role (bypass RLS)
  const adminClient = createServiceRoleClient();
  const { data: tokens, error: tokensError } = await adminClient
    .from('scim_tokens')
    .select('id, tenant_id, description, created_by, created_at, last_used_at, revoked_at')
    .eq('tenant_id', profile.tenant_id)
    .order('created_at', { ascending: false });

  if (tokensError) {
    return <ErrorDisplay message={tokensError.message} />;
  }

  // Determine the SCIM base URL from Supabase URL
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const scimUrl = supabaseUrl
    ? `${supabaseUrl}/functions/v1/scim/scim/v2`
    : '';

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">SCIM Provisioning</h1>
        <Link
          href={`/${tenantSlug}/admin`}
          className="text-sm text-fg-primary hover:underline"
        >
          ← Back to Admin
        </Link>
      </div>
      <SCIManager
        tenantSlug={tenantSlug}
        initialTokens={tokens ?? []}
        initialScimUrl={scimUrl}
      />
    </div>
  );
}
