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

export interface ResourceAuditInput {
  tenantId: string;
  userId: string | null;
  action: string;
  resourceType: string;
  resourceIds: string[];
  changes: Record<string, unknown>;
}

/**
 * One audit row per exported resource. `audit_logs.resource_id` is a uuid, so
 * a joined id list never fits: the insert used to fail silently for every
 * multi-resource export and no PHI export was recorded.
 */
export function buildResourceAuditRows(input: ResourceAuditInput): ExportAuditRow[] {
  return input.resourceIds.map((id) => ({
    tenant_id: input.tenantId,
    user_id: input.userId,
    action: input.action,
    resource_type: input.resourceType,
    resource_id: id,
    changes: input.changes,
  }));
}

/** The PDF case export: one row per case. */
export function buildExportAuditRows(
  tenantId: string,
  userId: string | null,
  caseIds: string[],
  residentName: string,
): ExportAuditRow[] {
  return buildResourceAuditRows({
    tenantId,
    userId,
    action: 'pdf_export',
    resourceType: 'case_entries',
    resourceIds: caseIds,
    changes: { case_count: caseIds.length, resident_name: residentName, format: 'pdf' },
  });
}

/**
 * The document header states who the export belongs to. It must come from the
 * caller's profile row, never from a request field a caller can choose.
 */
export function resolveExportIdentity(
  profile: ExportProfile | null,
  _payload: ExportPayloadIdentity,
): { residentName: string; tenantLabel: string } {
  const tenants = Array.isArray(profile?.tenants) ? profile?.tenants[0] : profile?.tenants;
  return {
    residentName: profile?.full_name ?? '',
    tenantLabel: tenants?.slug ?? '',
  };
}
