import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import ErrorBoundary from '@/components/ErrorBoundary';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function Denied({ reason }: { reason: string }) {
  return (
    <div className="pf-denied">
      <div className="pf-denied__card">
        <h1>Platform access required</h1>
        <p>{reason}</p>
        <a href="/login" className="pf-inline-link">
          Back to sign-in
        </a>
      </div>
    </div>
  );
}

/**
 * Platform operator area (T17). Tenant role labels confer nothing here:
 * only the platform_admins registry (active) at AAL2 passes. Deliberately
 * outside (authenticated)/[tenant] so no tenant shell, nav, or slug logic
 * applies. Denials render a generic page (no existence oracle).
 */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabase();
  const auth = await requirePlatformAdmin(supabase);
  if (!auth.ok) {
    return (
      <ErrorBoundary>
        <Denied reason="This area is restricted to platform operators." />
      </ErrorBoundary>
    );
  }

  return (
    <div className="pf-shell">
      <header className="pf-mast">
        <div className="pf-mast__inner">
          <div className="pf-brand">
            <span className="pf-brand__mark" aria-hidden="true">EL</span>
            <div>
              <p className="pf-brand__name" data-testid="platform-nav">Platform operations</p>
              <p className="pf-brand__context">Installation console</p>
            </div>
          </div>
          <p className="pf-brand__context">Tenant metadata only</p>
        </div>
      </header>
      <main className="pf-main">
        <ErrorBoundary>{children}</ErrorBoundary>
      </main>
    </div>
  );
}
