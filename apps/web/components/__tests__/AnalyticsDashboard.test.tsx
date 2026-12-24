import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import AnalyticsDashboard from '../AnalyticsDashboard';

function baseData(monthlyApprovalRate: { month: string; rate: number | null }[]) {
  return {
    monthlyVolume: [{ month: '2026-12', count: 4 }],
    specialtyBreakdown: [{ specialty: 'surgery', count: 4 }],
    supervisorWorkload: [],
    monthlyApprovalRate,
  };
}

describe('AnalyticsDashboard approval rate trend', () => {
  it('averages only months with decisions and keeps an all-rejected 0% month visible', () => {
    const rates = [
      ...Array.from({ length: 10 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, rate: null })),
      { month: '2026-11', rate: 0 },
      { month: '2026-12', rate: 0.5 },
    ];
    render(<AnalyticsDashboard data={baseData(rates)} />);

    const svg = screen.getByRole('img', {
      name: /Monthly approval rate trend, average 25% across 2 months with decisions/,
    });
    expect(svg).toBeTruthy();
    expect(screen.getByText('25%')).toBeTruthy();
    expect(screen.getByText('0%')).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
  });

  it('shows an empty message instead of 0% when there are no decisions', () => {
    const rates = Array.from({ length: 12 }, (_, i) => ({
      month: `2026-${String(i + 1).padStart(2, '0')}`,
      rate: null,
    }));
    render(<AnalyticsDashboard data={baseData(rates)} />);
    expect(screen.getByText('No approval decisions yet')).toBeTruthy();
    expect(screen.queryByText('0%')).toBeNull();
  });
});
