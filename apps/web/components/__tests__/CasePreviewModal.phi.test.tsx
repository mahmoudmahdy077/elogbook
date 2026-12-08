import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('framer-motion', () => {
  const Div = ({ children, ...rest }: { children?: React.ReactNode } & Record<string, unknown>) =>
    React.createElement('div', rest, children);
  return {
    motion: { div: Div },
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
    useReducedMotion: () => true,
  };
});

const single = vi.fn();
const select = vi.fn((_query: string) => ({ eq: () => ({ is: () => ({ single }) }) }));
const from = vi.fn(() => ({ select }));

// The real createClient returns a singleton; return one stable object so the
// component's fetch effect does not re-run on every render.
vi.mock('@/lib/supabase/client', () => {
  const stable = { from: (...args: Parameters<typeof from>) => from(...args) };
  return { createClient: () => stable };
});

import CasePreviewModal from '../CasePreviewModal';

const CASE = {
  id: 'case-1',
  case_date: '2026-12-01',
  status: 'pending',
  is_deidentified: false,
  field_values: {},
  profiles: [{ full_name: 'Dr. Salma Nabil', specialty: 'General Surgery' }],
  case_templates: [{ name: 'Laparoscopic cholecystectomy', specialty: 'General Surgery', fields: [] }],
  approval_requests: [],
};

describe('CasePreviewModal PHI handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    single.mockResolvedValue({ data: CASE, error: null });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ mrn: 'MRN-998877', dob: '1980-01-02', revealed: true }),
    });
  });

  it('keeps raw identifiers out of the preview payload until the audited reveal', async () => {
    render(<CasePreviewModal isOpen entryId="case-1" tenantSlug="demo" onClose={() => {}} />);

    await waitFor(() => expect(single).toHaveBeenCalled());
    expect(String(select.mock.calls[0]?.[0] ?? '')).not.toContain('patient_mrn');
    expect(String(select.mock.calls[0]?.[0] ?? '')).not.toContain('patient_dob');

    expect(await screen.findByText('Identifiers are hidden.')).toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /reveal identifiers/i }));

    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/demo/cases/case-1/phi-reveal',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(await screen.findByText('MRN-998877')).toBeInTheDocument();
    expect(screen.getByText(/recorded in the audit trail/i)).toBeInTheDocument();
  });
});
