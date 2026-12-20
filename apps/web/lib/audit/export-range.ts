/**
 * Normalize the date filters used by the audit log exports.
 *
 * The UI date inputs submit `YYYY-MM-DD`. Comparing that string directly
 * against `created_at` with `lte` treats it as midnight at the start of the
 * day, so the end date silently excluded almost every event on that day.
 * Date-only values are expanded to UTC day boundaries here; full ISO
 * timestamps pass through unchanged. Invalid or inverted ranges return a
 * clear error so the route can answer 400 instead of 500/empty CSV.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface NormalizedAuditDateRange {
  ok: true;
  from: string | null;
  to: string | null;
  fromIso: string | null;
  toIso: string | null;
}

export interface InvalidAuditDateRange {
  ok: false;
  error: string;
}

export type AuditDateRangeResult = NormalizedAuditDateRange | InvalidAuditDateRange;

export interface AuditDateRangeLabels {
  from?: string;
  to?: string;
}

function isValidDateOnly(value: string): boolean {
  const match = DATE_ONLY.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function parseBoundary(
  value: string,
  label: string,
  dayBoundary: 'start' | 'end',
): { ok: true; iso: string } | { ok: false; error: string } {
  if (DATE_ONLY.test(value)) {
    if (!isValidDateOnly(value)) {
      return { ok: false, error: `${label} must be a valid date in YYYY-MM-DD format.` };
    }
    const iso = dayBoundary === 'start'
      ? `${value}T00:00:00.000Z`
      : `${value}T23:59:59.999Z`;
    return { ok: true, iso };
  }

  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return {
      ok: false,
      error: `${label} must be a valid date in YYYY-MM-DD format or an ISO timestamp.`,
    };
  }
  return { ok: true, iso: value };
}

export function normalizeAuditDateRange(
  fromRaw?: string | null,
  toRaw?: string | null,
  labels?: AuditDateRangeLabels,
): AuditDateRangeResult {
  const from = fromRaw?.trim() || null;
  const to = toRaw?.trim() || null;
  const fromLabel = labels?.from ?? 'startDate';
  const toLabel = labels?.to ?? 'endDate';

  let fromIso: string | null = null;
  let toIso: string | null = null;

  if (from) {
    const parsed = parseBoundary(from, fromLabel, 'start');
    if (!parsed.ok) return parsed;
    fromIso = parsed.iso;
  }

  if (to) {
    const parsed = parseBoundary(to, toLabel, 'end');
    if (!parsed.ok) return parsed;
    toIso = parsed.iso;
  }

  if (fromIso && toIso && Date.parse(fromIso) > Date.parse(toIso)) {
    return { ok: false, error: `${fromLabel} must be on or before ${toLabel}.` };
  }

  return { ok: true, from, to, fromIso, toIso };
}
