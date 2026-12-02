/**
 * Export audit rows and document identity.
 *
 * The PDF edge function runs as the authenticated user, so the rows it reads
 * are RLS-scoped; these helpers only decide what the export records and what
 * the document header states. Kept dependency-free so the Deno unit test runs
 * offline.
 */

export interface ExportAuditRow {
  tenant_id: string;
  user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string;
  changes: Record<string, unknown>;
}

export interface ExportProfile {
  full_name?: string | null;
  tenants?: { slug?: string | null } | { slug?: string | null }[] | null;
}

export interface ExportPayloadIdentity {
  resident_name?: string;
  tenant?: string;
}

/** Current behaviour: one row whose resource_id is the joined id list. */
export function buildExportAuditRows(
  tenantId: string,
  userId: string | null,
  caseIds: string[],
  residentName: string,
): ExportAuditRow[] {
  return [{
    tenant_id: tenantId,
    user_id: userId,
    action: 'pdf_export',
    resource_type: 'case_entries',
    resource_id: caseIds.join(','),
    changes: { case_count: caseIds.length, resident_name: residentName, format: 'pdf' },
  }];
}

/** Current behaviour: the header is taken from the request body. */
export function resolveExportIdentity(
  _profile: ExportProfile | null,
  payload: ExportPayloadIdentity,
): { residentName: string; tenantLabel: string } {
  return { residentName: payload.resident_name ?? '', tenantLabel: payload.tenant ?? '' };
}
