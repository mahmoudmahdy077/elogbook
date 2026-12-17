export interface RotationInput {
  title: string;
  specialty: string;
  startDate: string;
  endDate: string;
  site: string;
  supervisorId: string;
  residentId?: string;
}

export interface RotationPayload {
  tenant_id: string;
  resident_id: string;
  title: string;
  specialty: string;
  start_date: string;
  end_date: string;
  site: string | null;
  supervisor_id: string | null;
}

const MANAGE_ROLES = ['director', 'institution_admin', 'admin'];

export function canManageRotations(role: string | null | undefined): boolean {
  return !!role && MANAGE_ROLES.includes(role);
}

export function validateRotationInput(
  input: RotationInput,
  options: { requireResident?: boolean } = {},
): string | null {
  if (!input.title.trim()) return 'Title is required.';
  if (!input.startDate) return 'Start date is required.';
  if (!input.endDate) return 'End date is required.';
  if (input.endDate < input.startDate) return 'End date must be on or after start date.';
  if (options.requireResident !== false && !input.residentId) return 'Resident is required.';
  return null;
}

export function buildRotationPayload(
  input: RotationInput & { tenantId: string; residentId: string },
): RotationPayload {
  const error = validateRotationInput(input);
  if (error) throw new Error(error);
  return {
    tenant_id: input.tenantId,
    resident_id: input.residentId,
    title: input.title.trim(),
    specialty: input.specialty.trim(),
    start_date: input.startDate,
    end_date: input.endDate,
    site: input.site.trim() || null,
    supervisor_id: input.supervisorId || null,
  };
}
