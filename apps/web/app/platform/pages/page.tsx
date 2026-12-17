import Link from 'next/link';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import PlatformPagesPanel from '../PlatformPagesPanel';
import type { PlatformPageSummary } from '@/lib/platform/site-pages';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** Platform public-page index and creation entry (S1-L7). */
export default async function PlatformPagesPage() {
  let pages: PlatformPageSummary[] = [];
  let error: string | null = null;
  try {
    const adminClient = createServiceRoleClient();
    const { data, error: queryError } = await adminClient
      .from('site_pages')
      .select('id, slug, locale, published_revision_id, created_at, updated_at')
      .eq('scope', 'platform')
      .order('slug', { ascending: true });
    if (queryError) error = 'Could not load platform pages.';
    else pages = (data ?? []) as PlatformPageSummary[];
  } catch {
    error = 'Could not load platform pages.';
  }

  return (
    <div className="pf-page">
      <div className="pf-head">
        <div>
          <h1>Public pages</h1>
          <p>
            Platform-authored pages for the public site. Publishing moves the published pointer;
            drafts never render publicly.
          </p>
        </div>
        <div className="pf-head__meta">
          <Link className="pf-inline-link" href="/platform">
            ← Back to Platform
          </Link>
        </div>
      </div>
      <PlatformPagesPanel initialPages={pages} initialError={error} />
    </div>
  );
}
