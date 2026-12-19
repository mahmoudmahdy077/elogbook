import { getAuthContext } from '@/lib/supabase/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import ErrorDisplay from '@/components/ErrorDisplay';
import WhiteLabelForm from './WhiteLabelForm';
import ThemeRevisionHistory from '@/components/ThemeRevisionHistory';
import { hasBrandingEntitlement } from '@/lib/branding-entitlement';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import {
  parseThemeRevisionRows,
  THEME_REVISIONS_PAGE_LIMIT,
  type ThemeRevision,
} from '@/lib/tenant/theme-revisions';

export default async function WhiteLabelPage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: tenantSlug } = await params;
  const auth = await getAuthContext();

  if (auth.tenant.slug !== tenantSlug) redirect('/login');
  if (!['director', 'institution_admin', 'admin'].includes(auth.profile.role)) {
    redirect(`/${tenantSlug}/dashboard`);
  }

  const supabase = await createServerSupabase();
  const { data: tenant, error: tenantError } = await supabase
    .from('tenants')
    .select('id, name, slug, custom_branding')
    .eq('id', auth.profile.tenant_id)
    .single();

  if (tenantError) {
    return <ErrorDisplay message={tenantError.message} />;
  }

  const branding = (tenant as unknown as { custom_branding?: Record<string, unknown> })?.custom_branding ?? {};

  // Branding is an Institution Enterprise feature; the API enforces the same
  // gate, so the form is read-only when the active plan lacks the flag.
  const hasBrandingFeature = await hasBrandingEntitlement(supabase, auth.profile.tenant_id);

  // tenant_theme_revisions is deny-by-default for authenticated clients; read
  // the tenant-scoped history server-side and pass only allowlisted fields.
  let revisions: ThemeRevision[] = [];
  let revisionsUnavailable = false;
  try {
    const adminClient = createServiceRoleClient();
    const { data: revisionRows, error: revisionsError } = await adminClient
      .from('tenant_theme_revisions')
      .select('id, version, config, created_at')
      .eq('tenant_id', auth.profile.tenant_id)
      .order('version', { ascending: false })
      .limit(THEME_REVISIONS_PAGE_LIMIT);
    if (revisionsError) {
      console.error('white-label revisions read error:', revisionsError.message);
      revisionsUnavailable = true;
    } else {
      revisions = parseThemeRevisionRows(revisionRows);
    }
  } catch (err) {
    console.error('white-label revisions read threw:', err instanceof Error ? err.message : err);
    revisionsUnavailable = true;
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">White-Label Branding</h1>
          <p className="text-sm text-text-muted mt-1">
            Customize logo and primary color for {tenantSlug}. Stored in <code className="text-xs bg-muted px-1 py-0.5 rounded">tenants.custom_branding</code> (JSONB).
          </p>
        </div>
        <Link href={`/${tenantSlug}/admin`} className="text-sm text-fg-primary hover:underline">
          ← Back to Admin
        </Link>
      </div>

      {!hasBrandingFeature && (
        <div className="panel p-4 mb-6 border border-amber-500/20 bg-amber-500/5">
          <p className="text-sm text-amber-700 dark:text-amber-400">
            Custom branding is available on the Institution Enterprise plan. Upgrade your plan to change these settings; the current values below stay visible but cannot be edited.
          </p>
        </div>
      )}

      <WhiteLabelForm
        tenantSlug={tenantSlug}
        tenantId={auth.profile.tenant_id}
        initialBranding={branding as Record<string, string>}
        disabled={!hasBrandingFeature}
      />

      {revisionsUnavailable ? (
        <div className="panel p-4 mt-6">
          <h2 className="text-sm font-medium mb-1">Branding history</h2>
          <p className="text-sm text-text-muted">
            Saved versions could not be loaded right now. Your current branding is unaffected.
          </p>
        </div>
      ) : (
        <ThemeRevisionHistory
          tenantSlug={tenantSlug}
          revisions={revisions}
          currentBranding={branding}
          canRevert={hasBrandingFeature}
        />
      )}

      <div className="panel p-4 mt-6">
        <h2 className="text-sm font-medium mb-2">Current branding JSON</h2>
        <pre className="text-xs bg-muted p-3 rounded-lg overflow-auto max-h-48">{JSON.stringify(branding, null, 2)}</pre>
        <p className="text-xs text-text-muted mt-2">
          Roadmap: self-serve logo upload (Supabase Storage), font selection, and email footer branding. Contact support for custom domain.
        </p>
      </div>
    </div>
  );
}
