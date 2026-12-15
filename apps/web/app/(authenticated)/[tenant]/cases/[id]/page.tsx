import { getAuthContext } from '@/lib/supabase/auth';
import { createServerSupabase } from '@/lib/supabase/server';
import Link from 'next/link';
import CaseActionButton from '@/components/CaseActionButton';
import { notFound, redirect } from 'next/navigation';
import ErrorDisplay from '@/components/ErrorDisplay';
import CaseAttachments from '@/components/CaseAttachments';
import CaseCommentsButton from '@/components/CaseCommentsButton';
import AIQualityPanel from '@/components/AIQualityPanel';
import { PhiFields } from '@/components/PhiFields';
import { StatusBadge } from '@elogbook/shared/components/web';
import type { StatusVariant } from '@elogbook/shared/components/web';

function statusToVariant(status: string): StatusVariant {
  if (status === 'draft' || status === 'pending' || status === 'approved' || status === 'rejected') {
    return status;
  }
  return 'draft';
}

export default async function CaseDetailPage({ params }: { params: Promise<{ tenant: string; id: string }> }) {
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
      case_templates(name, specialty, fields),
      profiles!case_entries_resident_id_fkey(full_name),
      tenants(tenant_type)
    `)
    .eq('id', id)
    .is('deleted_at', null)
    .single();

  if (entryError) {
    return <ErrorDisplay message={entryError.message} />;
  }

  if (!entry) notFound();

  const isResident = auth.profile.role === 'resident';
  if (isResident && entry.resident_id !== auth.profile.id) notFound();
  if (!isResident && entry.tenant_id !== auth.tenant.id) notFound();

  const template = (Array.isArray(entry.case_templates) ? entry.case_templates[0] : entry.case_templates) as
    | { name?: string; specialty?: string; fields?: Record<string, unknown>[] }
    | undefined;
  const resident = (Array.isArray(entry.profiles) ? entry.profiles[0] : entry.profiles) as
    | { full_name?: string }
    | undefined;

  const { data: phiRows } = await supabase.rpc('get_case_phi_display', {
    p_case_ids: [entry.id],
  });
  const phi = ((phiRows ?? []) as Array<{ mrn_masked: string | null; dob_masked: string | null; has_phi: boolean }>)[0];

  const { data: approvals, error: approvalsError } = await supabase
    .from('approval_requests')
    .select('*, profiles(full_name)')
    .eq('entry_id', id)
    .order('requested_at', { ascending: false });

  if (approvalsError) {
    return <ErrorDisplay message={approvalsError.message} />;
  }

  const caseDate = new Date(`${entry.case_date}T00:00:00Z`);
  const caseDateLabel = Number.isNaN(caseDate.getTime())
    ? entry.case_date
    : caseDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  return (
    <div className="case-sheet">
      {/* U5.5: PHI/confidentiality notice. De-identified cases say the MRN/DOB
          are intentionally blank; identified cases warn the viewer. */}
      {entry.is_deidentified ? (
        <div className="case-note" role="status">
          <span>This case is de-identified. Patient MRN and DOB are not stored; a hash is used for matching.</span>
        </div>
      ) : (
        <div className="case-note case-note--phi" role="status">
          <span><strong>PHI:</strong> This case contains identified patient data. Handle with care per HIPAA guidelines.</span>
        </div>
      )}

      <div className="case-sheet__head">
        <div>
          <h1>{template?.name}</h1>
          <p className="case-sheet__by">
            {template?.specialty}, logged by {resident?.full_name}
          </p>
        </div>
        <StatusBadge status={statusToVariant(entry.status)} size="sm" />
      </div>

      <section className="case-block">
        <h2>Patient and date</h2>
        <div className="case-facts">
          {!entry.is_deidentified && (
            <div className="case-phi">
              <PhiFields
                mrnMasked={phi?.mrn_masked ?? '—'}
                dobMasked={phi?.dob_masked ?? '—'}
                entryId={entry.id}
                tenantSlug={tenantSlug}
                hasPhi={Boolean(phi?.has_phi)}
              />
            </div>
          )}
          <dl className="case-fact">
            <dt>Case date</dt>
            <dd>{caseDateLabel}</dd>
          </dl>
        </div>
      </section>

      {Array.isArray(template?.fields) && (
        <section className="case-block">
          <h2>Case details</h2>
          <dl className="case-dl">
            {(template.fields as Record<string, unknown>[]).map((f) => (
              <div key={f.key as string}>
                <dt>{f.label as string}</dt>
                <dd>{String((entry.field_values as Record<string, unknown>)[f.key as string] ?? '—')}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <div className="case-inline-actions">
        {(entry.status === 'draft' || entry.status === 'rejected') && isResident && (
          <>
            <Link href={`/${tenantSlug}/cases/${id}/edit`} className="case-btn">
              Edit Case
            </Link>
            {/* Without this, a saved draft could never enter the approval
                queue: the only draft->pending transition is this route.
                A rejected case can be corrected (edit saves it back to draft)
                or resubmitted as-is; submit_case reopens it. */}
            <CaseActionButton
              url={`/${tenantSlug}/cases/${id}/submit`}
              label={entry.status === 'rejected' ? 'Resubmit for approval' : 'Submit for approval'}
              pendingLabel="Submitting…"
              confirmMessage={
                entry.status === 'rejected'
                  ? 'Resubmit this case for supervisor approval? It becomes read-only afterwards.'
                  : 'Submit this draft for supervisor approval? It becomes read-only afterwards.'
              }
            />
          </>
        )}
        {entry.status === 'approved' && isResident && (
          <>
            <div className="case-note case-note--ok" style={{ flex: '1 1 320px' }}>
              <span>This case has been logged and is part of your permanent record.</span>
            </div>
            {(!approvals || approvals.length === 0) && (
              <CaseActionButton
                url={`/${tenantSlug}/cases/${id}/request-verification`}
                label="Request verification"
                pendingLabel="Sending…"
                variant="secondary"
              />
            )}
          </>
        )}
        {entry.status === 'approved' && !isResident && (
          <div className="case-note case-note--ok" style={{ flex: '1 1 320px' }}>
            <span>This case has been logged and is part of the resident&apos;s permanent record.</span>
          </div>
        )}
        <Link href={`/${tenantSlug}/cases/new?duplicateFrom=${entry.id}`} className="case-btn">
          Duplicate
        </Link>
      </div>

      {approvals && approvals.length > 0 && (
        <section className="case-block" style={{ borderBottom: 'none' }}>
          <h2>Approval History</h2>
          <div className="case-history">
            {approvals.map((a: { id: string; supervisor_id: string; status: string; comment: string | null; resolved_at: string | null; profiles?: { full_name?: string } }) => (
              <div key={a.id} className="case-history__row">
                <div>
                  <p className="case-history__who">{a.profiles?.full_name}</p>
                  <p className="case-history__comment">{a.comment || 'No comment'}</p>
                </div>
                <StatusBadge status={statusToVariant(a.status)} size="sm" />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* AI quality scoring: supervisor+ only, de-identified cases only
          (the ai-quality edge function hard-codes both gates). */}
      {!isResident && entry.is_deidentified && (
        <AIQualityPanel
          tenantId={entry.tenant_id}
          caseEntryId={entry.id}
          viewerRole={auth.profile.role}
        />
      )}

      <CaseCommentsButton
        caseEntryId={entry.id}
        tenantId={entry.tenant_id}
        currentUserId={auth.profile.id}
      />

      <CaseAttachments
        caseId={id}
        tenantSlug={tenantSlug}
        tenantId={entry.tenant_id}
        viewerProfileId={auth.profile.id}
        viewerRole={auth.profile.role}
      />
    </div>
  );
}
