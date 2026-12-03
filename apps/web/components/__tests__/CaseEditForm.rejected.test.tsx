import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

/**
 * CORE loop 2 — correcting a rejected case.
 *
 * The chosen path is rejected -> draft on edit, then draft -> pending on
 * submit. Saving the edit form for a rejected case must therefore write
 * status='draft' in the same update; a plain field update leaves the case
 * rejected and the resident stuck.
 */

const h = vi.hoisted(() => ({
  updatePayloads: [] as Record<string, unknown>[],
  push: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: h.push, replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({ tenant: 'demo' }),
}));

vi.mock('@/components/Toast', () => ({
  useToast: () => ({ show: h.toast }),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      update: (payload: Record<string, unknown>) => {
        h.updatePayloads.push(payload);
        return { eq: () => ({ error: null }) };
      },
    }),
  }),
}));

import CaseEditForm from '../CaseEditForm';

const REJECTED_ENTRY = {
  id: 'c-rejected',
  tenant_id: 't-demo',
  resident_id: 'p-res',
  template_id: 'tpl-1',
  patient_mrn: 'MRN-1',
  patient_dob: '1990-01-01',
  patient_age_years: null,
  case_date: '2026-12-01',
  field_values: { procedure: 'Appendectomy' },
  status: 'rejected',
  is_deidentified: false,
  accreditation_mappings: [],
  case_templates: {
    name: 'General Surgery',
    specialty: 'Surgery',
    fields: [{ key: 'procedure', label: 'Procedure', type: 'text', required: true }],
  },
};

describe('CaseEditForm — rejected case correction', () => {
  beforeEach(() => {
    h.updatePayloads.length = 0;
    h.push.mockClear();
    h.toast.mockClear();
  });

  it('saves a rejected case as a draft so it can be submitted again', async () => {
    render(<CaseEditForm entry={REJECTED_ENTRY as never} tenantSlug="demo" />);
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
    expect(h.updatePayloads[0].status).toBe('draft');
    expect(h.updatePayloads[0].field_values).toEqual({ procedure: 'Appendectomy' });
    expect(h.push).toHaveBeenCalledWith('/demo/cases/c-rejected');
  });

  it('keeps a draft a draft when saving', async () => {
    render(<CaseEditForm entry={{ ...REJECTED_ENTRY, status: 'draft' } as never} tenantSlug="demo" />);
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(h.updatePayloads).toHaveLength(1));
    expect(h.updatePayloads[0].status).toBeUndefined();
  });

  it('blocks save when a required template field is empty', async () => {
    const empty = {
      ...REJECTED_ENTRY,
      field_values: { procedure: '' },
    };
    render(<CaseEditForm entry={empty as never} tenantSlug="demo" />);
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    expect(h.updatePayloads).toHaveLength(0);
  });
});
