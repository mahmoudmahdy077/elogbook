import { getAuthContext, canAccessTenant } from '@/lib/supabase/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import { isTenantModulePathHidden, readTenantModules } from '@/lib/tenant/modules';
import { parseBranding, brandingCssVars } from '@/lib/tenant-branding';
import { redirect } from 'next/navigation';
import Sidebar from '@/components/Sidebar';
import MobileNav from '@/components/MobileNav';
import ClientProviders from '@/components/ClientProviders';
import { SubscriptionStatusProvider } from '@/components/SubscriptionStatusProvider';
import ReadOnlyBanner from '@/components/ReadOnlyBanner';
import Breadcrumbs from '@/components/Breadcrumbs';
import TenantBrandMark from '@/components/TenantBrandMark';
import TenantBrandFooter from '@/components/TenantBrandFooter';

type NavLink = {
  href: string;
  label: string;
  roles: string[];
};

const NAV_LINKS: NavLink[] = [
  { href: '/dashboard', label: 'Dashboard', roles: ['resident', 'supervisor', 'director', 'institution_admin', 'admin'] },
  { href: '/cases', label: 'Cases', roles: ['resident', 'supervisor', 'director', 'institution_admin', 'admin'] },
  { href: '/approvals', label: 'Approvals', roles: ['supervisor', 'director', 'institution_admin', 'admin'] },
  { href: '/goals', label: 'Goals', roles: ['resident', 'supervisor', 'director', 'institution_admin', 'admin'] },
  { href: '/milestones', label: 'Milestones', roles: ['director', 'institution_admin', 'admin'] },
  { href: '/reflections', label: 'Reflections', roles: ['resident', 'supervisor', 'director', 'institution_admin', 'admin'] },
  { href: '/rotations', label: 'Rotations', roles: ['director', 'institution_admin', 'admin'] },
  { href: '/reports', label: 'Reports', roles: ['resident', 'supervisor', 'director', 'institution_admin', 'admin'] },
  { href: '/evaluate', label: 'Evaluate', roles: ['supervisor', 'director', 'institution_admin', 'admin'] },
  { href: '/resident/evaluations', label: 'My Evaluations', roles: ['resident'] },
  { href: '/resident/duty-hours', label: 'Duty Hours', roles: ['resident', 'supervisor', 'director', 'institution_admin', 'admin'] },
  { href: '/billing', label: 'Billing', roles: ['institution_admin', 'admin'] },
  { href: '/analytics', label: 'Analytics', roles: ['director', 'institution_admin', 'admin'] },
  { href: '/benchmarks', label: 'Benchmarks', roles: ['director', 'institution_admin', 'admin'] },
  { href: '/audit', label: 'Audit', roles: ['director', 'institution_admin', 'admin'] },
  { href: '/compliance', label: 'Compliance', roles: ['director', 'institution_admin', 'admin'] },
  { href: '/admin', label: 'Admin', roles: ['director', 'institution_admin', 'admin'] },
  { href: '/invites', label: 'Invites', roles: ['resident', 'supervisor', 'director', 'institution_admin', 'admin'] },
  { href: '/settings', label: 'Settings', roles: ['resident', 'supervisor', 'director', 'institution_admin', 'admin'] },
];

export default async function TenantLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: paramTenant } = await params;

  let auth;
  try {
    auth = await getAuthContext();
  } catch {
    redirect('/login');
  }

  // P6.1: onboarding guard
  if (!auth.profile.onboarding_completed) {
    redirect('/onboarding');
  }

  if (!canAccessTenant(auth, paramTenant)) {
    redirect(`/${auth.tenant.slug}/dashboard`);
  }

  // P6.1: enforce TOTP MFA for director / institution_admin / admin.
  // The /mfa/* pages live at the top level (outside this layout), so
  // no recursion guard is needed here.
  if (auth.mfaRequired) {
    const target = auth.mfaEnrolled ? '/mfa/verify' : '/mfa/enroll';
    redirect(`${target}?next=/${auth.tenant.slug}/dashboard`);
  }

  const userRole = auth.profile.role;
  const tenantSlug = auth.tenant.slug;
  const subscriptionStatus = (auth.subscription?.status as 'active' | 'trialing' | 'past_due' | 'unpaid' | 'canceled') ?? 'active';

  let tenantModules;
  try {
    const supabase = await createServerSupabase();
    tenantModules = await readTenantModules(supabase, auth.profile.tenant_id);
  } catch {
    tenantModules = undefined;
  }

  const visibleLinks = NAV_LINKS.filter(
    (link) =>
      link.roles.includes(userRole) &&
      (!tenantModules || !isTenantModulePathHidden(link.href, tenantModules)),
  );

  let pendingApprovals = 0;
  if (visibleLinks.some((l) => l.label === 'Approvals')) {
    // T26: shared memoized entry point with the dashboard page (one RPC
    // per load instead of two). Errors ignored here; the page surfaces them.
    const { getDashboardData } = await import('@/lib/dashboard-data');
    const { data } = await getDashboardData(auth.profile.tenant_id, auth.profile.id, userRole);
    if (data) {
      pendingApprovals = (data as Record<string, unknown>).pending_approvals as number ?? 0;
    }
  }

  // T21: tenant branding applies on initial server render (no flash, no
  // client fetch). Only validated values reach the style attribute, logo,
  // brand name and footer.
  const branding = parseBranding(auth.tenant.custom_branding);
  const brandingStyle = brandingCssVars(branding);

  return (
    <div className="min-h-screen bg-backdrop flex" style={brandingStyle}>
      <Sidebar
        visibleLinks={visibleLinks}
        tenantSlug={tenantSlug}
        pendingCount={pendingApprovals}
        userId={auth.user.id}
        tenantId={auth.profile.tenant_id}
        branding={branding}
        user={{
          name: auth.profile.full_name,
          role: auth.profile.role,
          tenantName: auth.tenant.slug,
        }}
      />
      <MobileNav
        visibleLinks={visibleLinks}
        tenantSlug={tenantSlug}
        userId={auth.user.id}
        tenantId={auth.profile.tenant_id}
      />
      <SubscriptionStatusProvider status={subscriptionStatus} periodEnd={auth.subscription?.current_period_end}>
        <main id="main-content" className="flex-1 overflow-auto pb-24 md:pb-6">
          <ReadOnlyBanner tenantSlug={tenantSlug} />
          {/* U2.4 + U2.5: responsive padding (p-3 on phones, p-6 on larger) + content max-width for readability. */}
          <div className="p-3 sm:p-6">
            {/* S1-L2: compact brand header on mobile, where the sidebar is hidden. */}
            <div className="md:hidden mb-3 flex items-center gap-2 px-1">
              <TenantBrandMark branding={branding} />
            </div>
            {/* U2.2: Breadcrumbs on sub-pages for navigation context. */}
            <Breadcrumbs tenantSlug={tenantSlug} />
            <div className="max-w-7xl mx-auto w-full">
              <ClientProviders>{children}</ClientProviders>
              <TenantBrandFooter branding={branding} />
            </div>
          </div>
        </main>
      </SubscriptionStatusProvider>
    </div>
  );
}
