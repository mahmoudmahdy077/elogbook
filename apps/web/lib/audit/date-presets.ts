/**
 * Quick UTC day ranges for the tenant audit trail date filter.
 *
 * Dates are date-only YYYY-MM-DD strings, matching the page and API date
 * inputs (which expand them to UTC day boundaries). "Last 7 days" includes
 * today plus the previous 6 UTC days.
 */

export const AUDIT_DATE_PRESET_DEFS = [
  { id: 'last7', label: 'Last 7 days', days: 7 },
  { id: 'last30', label: 'Last 30 days', days: 30 },
] as const;

export type AuditDatePresetId = (typeof AUDIT_DATE_PRESET_DEFS)[number]['id'];

const PRESET_DAYS: Record<AuditDatePresetId, number> = { last7: 7, last30: 30 };

export function auditPresetDateRange(
  preset: AuditDatePresetId,
  now: Date = new Date(),
): { from: string; to: string } {
  if (!Number.isFinite(now.getTime())) {
    throw new RangeError('auditPresetDateRange requires a valid Date.');
  }
  const days = PRESET_DAYS[preset];
  const toDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const fromDate = new Date(toDate.getTime());
  fromDate.setUTCDate(toDate.getUTCDate() - (days - 1));
  return {
    from: fromDate.toISOString().slice(0, 10),
    to: toDate.toISOString().slice(0, 10),
  };
}

export function auditDatePresetRanges(
  now: Date = new Date(),
): Array<{ id: AuditDatePresetId; label: string; from: string; to: string }> {
  return AUDIT_DATE_PRESET_DEFS.map((preset) => ({
    id: preset.id,
    label: preset.label,
    ...auditPresetDateRange(preset.id, now),
  }));
}
