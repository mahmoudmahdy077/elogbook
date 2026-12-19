import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import AdminTabPanel from '@/components/AdminTabPanel';
import ErrorDisplay from '@/components/ErrorDisplay';
import TenantReleaseNoticesPanel from '@/components/TenantReleaseNoticesPanel';
import { buildTenantReleaseNotices } from '@/lib/platform/tenant-release-notice';
import { readReleaseInfo } from '@/lib/platform/release-info';
import { parseTenantModules } from '@/lib/tenant/modules';

export default async function AdminPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant: tenantSlug } = await params;
  const supabase = await createServerSupabase();
  // ai_config / payment_gateway_config deliberately have SELECT revoked from
  // `authenticated` (00053_encrypt_secrets). Reading them with the user client
  // raised `permission denied` and the whole Admin page rendered an error.
  const adminDb = createServiceRoleClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, tenant_id, tenants!inner(slug, name)')
    .eq('user_id', user.id)
    .single();

  if (!profile) redirect('/login');

  const tenant = profile.tenants as unknown as { slug: string; name: string };
  if (!tenant || tenant.slug !== tenantSlug) redirect('/login');

  if (!['director', 'institution_admin', 'admin'].includes(profile.role)) {
    redirect('/login');
  }

  const [
    { data: templates, error: templatesError },
    { data: users, error: usersError },
    { data: aiConfigRaw, error: aiConfigError },
    { data: paymentConfigRaw, error: paymentConfigError },
    { count: totalCases, error: totalCountError },
    { count: pendingCases, error: pendingCountError },
    { data: tenantSettingsRaw, error: tenantSettingsError },
    { data: announcementRowsRaw, error: announcementsError },
  ] = await Promise.all([
      supabase
        .from('case_templates')
        .select('*')
        .eq('tenant_id', profile.tenant_id)
        .order('created_at', { ascending: false }),
      supabase
        .from('profiles')
        .select('*')
        .eq('tenant_id', profile.tenant_id)
        .order('created_at', { ascending: false }),
      adminDb
        .from('ai_config')
        .select('id, tenant_id, provider, model, endpoint_url, is_active, api_key_enc')
        .eq('tenant_id', profile.tenant_id)
        .maybeSingle(),
      adminDb
        .from('payment_gateway_config')
        .select('id, tenant_id, provider, publishable_key, endpoint_url, is_active, secret_key_enc, webhook_secret_enc')
        .eq('tenant_id', profile.tenant_id)
        .maybeSingle(),
      supabase
        .from('case_entries')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', profile.tenant_id)
        .is('deleted_at', null),
      supabase
        .from('case_entries')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', profile.tenant_id)
        .eq('status', 'pending')
        .is('deleted_at', null),
      adminDb
        .from('tenant_settings')
        .select('features')
        .eq('tenant_id', profile.tenant_id)
        .maybeSingle(),
      adminDb.rpc('get_active_web_announcements_for_tenant', { p_tenant_slug: tenantSlug }),
    ]);

  if (templatesError) return <ErrorDisplay message={templatesError.message} />;
  if (usersError) return <ErrorDisplay message={usersError.message} />;
  if (aiConfigError) return <ErrorDisplay message={aiConfigError.message} />;
  if (paymentConfigError) return <ErrorDisplay message={paymentConfigError.message} />;
  if (totalCountError) return <ErrorDisplay message={totalCountError.message} />;
  if (pendingCountError) return <ErrorDisplay message={pendingCountError.message} />;
  if (tenantSettingsError) return <ErrorDisplay message={tenantSettingsError.message} />;

  interface AiConfigRaw {
    id: string;
    tenant_id: string;
    provider: string;
    model: string;
    endpoint_url: string | null;
    is_active: boolean;
    api_key_enc?: string | null;
  }

  interface PaymentConfigRaw {
    id: string;
    tenant_id: string;
    provider: string;
    publishable_key: string;
    endpoint_url: string | null;
    is_active: boolean;
    secret_key_enc?: string | null;
    webhook_secret_enc?: string | null;
  }

  const aiConfig = aiConfigRaw
    ? {
        id: (aiConfigRaw as AiConfigRaw).id,
        tenant_id: (aiConfigRaw as AiConfigRaw).tenant_id,
        provider: (aiConfigRaw as AiConfigRaw).provider,
        model: (aiConfigRaw as AiConfigRaw).model,
        endpoint_url: (aiConfigRaw as AiConfigRaw).endpoint_url,
        is_active: (aiConfigRaw as AiConfigRaw).is_active,
        has_key: !!((aiConfigRaw as AiConfigRaw).api_key_enc),
      }
    : null;

  const paymentConfig = paymentConfigRaw
    ? {
        id: (paymentConfigRaw as PaymentConfigRaw).id,
        tenant_id: (paymentConfigRaw as PaymentConfigRaw).tenant_id,
        provider: (paymentConfigRaw as PaymentConfigRaw).provider,
        publishable_key: (paymentConfigRaw as PaymentConfigRaw).publishable_key,
        endpoint_url: (paymentConfigRaw as PaymentConfigRaw).endpoint_url,
        is_active: (paymentConfigRaw as PaymentConfigRaw).is_active,
        has_secret_key: !!((paymentConfigRaw as PaymentConfigRaw).secret_key_enc),
        has_webhook_secret: !!((paymentConfigRaw as PaymentConfigRaw).webhook_secret_enc),
      }
    : null;

  // Release notices are best-effort: an announcement read failure must never
  // block the tenant admin page. Null marks the list as unavailable rather
  // than pretending there are no notices.
  const releaseNotices = buildTenantReleaseNotices(
    readReleaseInfo(),
    announcementsError ? null : announcementRowsRaw,
  );

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">Admin Panel</h1>
      <TenantReleaseNoticesPanel notices={releaseNotices} />
      <AdminTabPanel
        tenantSlug={tenantSlug}
        tenantId={profile.tenant_id}
        tenantName={tenant.name}
        profileRole={profile.role}
        templates={templates ?? []}
        users={users ?? []}
        aiConfig={aiConfig}
        paymentConfig={paymentConfig}
        totalCases={totalCases ?? 0}
        pendingCases={pendingCases ?? 0}
        initialModules={parseTenantModules((tenantSettingsRaw as { features?: unknown } | null)?.features)}
      />
    </div>
  );
}
