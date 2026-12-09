import { getAuthContext } from '@/lib/supabase/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import { notFound, redirect } from 'next/navigation';
import ErrorDisplay from '@/components/ErrorDisplay';
import CaseEditForm from '@/components/CaseEditForm';

export default async function CaseEditPage({ params }: { params: Promise<{ tenant: string; id: string }> }) {
  const { tenant: tenantSlug, id } = await params;
  const auth = await getAuthContext();

  if (auth.tenant.slug !== tenantSlug) redirect('/login');

  const supabase = await createServerSupabase();

  const { data: entry, error: entryError } = await supabase
    .from('case_entries')
    .select(`
      *,
      case_templates(name, specialty, fields)
    `)
    .eq('id', id)
    .is('deleted_at', null)
    .single();

  if (entryError) {
    return <ErrorDisplay message={entryError.message} />;
  }

  if (!entry) notFound();

  // Only the resident who owns the case can edit it
  if (entry.resident_id !== auth.profile.id) notFound();

  // Drafts are editable directly. A rejected case is corrected here too: the
  // resident saves it back to draft (CaseEditForm), then submits it again.
  // CORE loop 2: before this, a rejected case had no edit path at all.
  if (entry.status !== 'draft' && entry.status !== 'rejected') {
    return <ErrorDisplay message="Only draft or rejected cases can be edited." />;
  }

  return (
    <CaseEditForm
      entry={entry}
      tenantSlug={tenantSlug}
    />
  );
}
