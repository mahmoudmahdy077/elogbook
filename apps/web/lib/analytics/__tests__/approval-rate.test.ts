import { describe, it, expect } from 'vitest';
import {
  averageApprovalRate,
  decidedApprovalMonths,
  formatApprovalRate,
  type MonthlyApprovalRate,
} from '../approval-rate';

const rows: MonthlyApprovalRate[] = [
  { month: '2026-09', rate: null },
  { month: '2026-10', rate: 0.5 },
  { month: '2026-11', rate: null },
  { month: '2026-12', rate: 0 },
];

describe('analytics approval-rate helpers', () => {
  it('keeps only months with real approve/reject decisions', () => {
    expect(decidedApprovalMonths(rows)).toEqual([
      { month: '2026-10', rate: 0.5 },
      { month: '2026-12', rate: 0 },
    ]);
  });

  it('averages only decided months and keeps all-rejected 0% months in the average', () => {
    expect(averageApprovalRate(rows)).toBe(0.25);
  });

  it('ignores months with no decisions instead of treating them as 0%', () => {
    const manyEmpty: MonthlyApprovalRate[] = [
      ...Array.from({ length: 10 }, (_, i) => ({
        month: `2026-${String(i + 1).padStart(2, '0')}`,
        rate: null,
      })),
      { month: '2026-11', rate: 1 },
      { month: '2026-12', rate: 0.5 },
    ];
    expect(averageApprovalRate(manyEmpty)).toBe(0.75);
  });

  it('returns null when there are no decisions at all', () => {
    expect(averageApprovalRate([{ month: '2026-12', rate: null }])).toBeNull();
    expect(averageApprovalRate([])).toBeNull();
  });

  it('ignores non-finite rates and formats percentages', () => {
    expect(
      decidedApprovalMonths([
        { month: '2026-11', rate: Number.NaN },
        { month: '2026-12', rate: 0.666 },
      ]),
    ).toEqual([{ month: '2026-12', rate: 0.666 }]);
    expect(formatApprovalRate(0.25)).toBe('25%');
    expect(formatApprovalRate(0)).toBe('0%');
    expect(formatApprovalRate(null)).toBe('N/A');
  });
});
