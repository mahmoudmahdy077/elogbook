import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { validatePageContent } from '@/lib/site-content';

export const runtime = 'nodejs';

/**
 * Publish a draft revision atomically-ish (T24): re-validate content,
 * archive the previous pointer, move the published pointer, audit.
 * `expected_current_revision_id` gives optimistic concurrency: a stale
 * editor gets 409 instead of silently superseding a colleague's publish.
 * Revert = publish the old revision's content as a NEW revision (history
 * rows are never mutated).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: pageId } = await params;
  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  let body: { revision_id?: string; expected_current_revision_id?: string | null };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (!body.revision_id) {
    return NextResponse.json({ error: 'revision_id is required' }, { status: 400 });
  }

  const adminClient = createServiceRoleClient();
  const { data: page } = await adminClient
    .from('site_pages')
    .select('id, published_revision_id')
    .eq('id', pageId)
    .eq('scope', 'platform')
    .single();
  if (!page) return NextResponse.json({ error: 'Page not found' }, { status: 404 });

  const currentPointer = (page as { published_revision_id?: string | null }).published_revision_id ?? null;
  if (
    body.expected_current_revision_id !== undefined &&
    body.expected_current_revision_id !== currentPointer
  ) {
    return NextResponse.json(
      { error: 'Page was published since you loaded it; reload and retry' },
      { status: 409 },
    );
  }

  const { data: revision } = await adminClient
    .from('site_page_revisions')
    .select('id, content, status')
    .eq('id', body.revision_id)
    .eq('page_id', pageId)
    .single();
  const rev = revision as { id: string; content: unknown; status: string } | null;
  if (!rev) return NextResponse.json({ error: 'Revision not found' }, { status: 404 });

  const validation = validatePageContent(rev.content);
  if (!validation.ok) {
    return NextResponse.json({ error: `Revision no longer validates: ${validation.errors.join('; ')}` }, { status: 400 });
  }

  // Atomic CAS + platform audit: single RPC locks the platform-scope page
  // row, checks the expected pointer, archives/publishes/moves and writes
  // the platform_audit_logs row in one transaction (fail closed).
  const expectationSet = body.expected_current_revision_id !== undefined;
  const { error: rpcError } = await supabase.rpc('platform_publish_web_page', {
    p_page_id: pageId,
    p_revision_id: rev.id,
    p_expected_pointer: body.expected_current_revision_id ?? null,
    p_expectation_set: expectationSet,
  });
  if (rpcError) {
    const msg = rpcError.message ?? '';
    if (/pointer_conflict/i.test(msg) || (rpcError as { code?: string }).code === 'P0003') {
      return NextResponse.json(
        { error: 'Page was published since you loaded it; reload and retry' },
        { status: 409 },
      );
    }
    if (/revision_mismatch|revision_not_found|page not found/i.test(msg)) {
      return NextResponse.json({ error: msg || 'Revision not found' }, { status: 404 });
    }
    return NextResponse.json({ error: msg || 'Publish failed' }, { status: 500 });
  }

  return NextResponse.json({ success: true, published_revision_id: rev.id });
}
