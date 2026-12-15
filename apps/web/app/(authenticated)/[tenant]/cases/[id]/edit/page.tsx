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
      id, tenant_id, resident_id, template_id, case_date, field_values, status,
      is_deidentified, patient_age_years, patient_hash, accreditation_mappings,
      procedure_codes, canmeds_roles, created_at, updated_at, deleted_at,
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
  if (entry.status !== 'draft' && entry.status !== 'rejected') {
    return <ErrorDisplay message="Only draft or rejected cases can be edited." />;
  }

  // The edit form prefills the resident's own draft identifiers; this goes
  // through the audited reveal RPC (raw columns are not directly selectable).
  const { data: phi, error: phiError } = await supabase.rpc('reveal_case_phi', {
    p_case_id: id,
  });
  if (phiError) {
    return <ErrorDisplay message={phiError.message} />;
  }
  const edited = {
    ...entry,
    patient_mrn: (phi as { patient_mrn?: string | null } | null)?.patient_mrn ?? null,
    patient_dob: (phi as { patient_dob?: string | null } | null)?.patient_dob ?? null,
  } as unknown as import('react').ComponentProps<typeof CaseEditForm>['entry'];

  return (
    <CaseEditForm
      entry={edited}
      tenantSlug={tenantSlug}
    />
  );
}
