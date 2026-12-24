/**
 * S1-L31: approval-rate trend helpers.
 *
 * Months with no approve/reject decisions carry a null rate from
 * get_analytics_data(). They must not drag the displayed average toward 0%,
 * while a month where every decision was a rejection is a real 0% and stays.
 */
export interface MonthlyApprovalRate {
  month: string;
  rate: number | null;
}

export interface DecidedApprovalMonth {
  month: string;
  rate: number;
}

export function decidedApprovalMonths(
  rows: readonly MonthlyApprovalRate[],
): DecidedApprovalMonth[] {
  return rows.filter(
    (row): row is DecidedApprovalMonth =>
      typeof row.rate === 'number' && Number.isFinite(row.rate),
  );
}

export function averageApprovalRate(
  rows: readonly MonthlyApprovalRate[],
): number | null {
  const decided = decidedApprovalMonths(rows);
  if (decided.length === 0) return null;
  const total = decided.reduce((sum, row) => sum + row.rate, 0);
  return total / decided.length;
}

export function formatApprovalRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return 'N/A';
  return `${(rate * 100).toFixed(0)}%`;
}
