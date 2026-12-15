import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  entry: null as Record<string, unknown> | null,
  entryError: null as { message: string } | null,
  notFound: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    h.notFound();
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (url: string) => {
    h.redirect(url);
    throw new Error('NEXT_REDIRECT');
  },
}));

vi.mock('@/lib/supabase/auth', () => ({
  getAuthContext: vi.fn().mockResolvedValue({
    tenant: { slug: 'demo', id: 't-1' },
    profile: { id: 'p-res', role: 'resident' },
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: () => Promise.resolve({
    from: () => ({
      select: () => ({
        eq: () => ({
          is: () => ({
            single: () => Promise.resolve({ data: h.entry, error: h.entryError }),
          }),
        }),
      }),
    }),
    rpc: () => Promise.resolve({ data: { patient_mrn: null, patient_dob: null }, error: null }),
  }),
}));

vi.mock('@/components/CaseEditForm', () => ({
  default: vi.fn(() => null),
}));

import CaseEditPage from './page';
import CaseEditForm from '@/components/CaseEditForm';

function makeEntry(status: string) {
  return {
    id: 'c-1',
    resident_id: 'p-res',
    status,
    case_templates: { name: 'T', specialty: 'Surgery', fields: [] },
  };
}

describe('CaseEditPage status guard', () => {
  beforeEach(() => {
    h.entry = null;
    h.entryError = null;
    h.notFound.mockClear();
    h.redirect.mockClear();
    vi.mocked(CaseEditForm).mockClear();
  });

  it('allows a resident to edit a rejected case', async () => {
    h.entry = makeEntry('rejected');
    const element = await CaseEditPage({ params: Promise.resolve({ tenant: 'demo', id: 'c-1' }) });
    expect(element.type).toBe(CaseEditForm);
    expect(element.props.entry.status).toBe('rejected');
  });

  it('allows a resident to edit a draft case', async () => {
    h.entry = makeEntry('draft');
    const element = await CaseEditPage({ params: Promise.resolve({ tenant: 'demo', id: 'c-1' }) });
    expect(element.type).toBe(CaseEditForm);
  });

  it('still refuses to edit a pending case', async () => {
    h.entry = makeEntry('pending');
    const element = await CaseEditPage({ params: Promise.resolve({ tenant: 'demo', id: 'c-1' }) });
    expect(element.type).not.toBe(CaseEditForm);
    expect(element.props.message).toMatch(/draft or rejected/i);
  });

  it('still refuses to edit an approved case', async () => {
    h.entry = makeEntry('approved');
    const element = await CaseEditPage({ params: Promise.resolve({ tenant: 'demo', id: 'c-1' }) });
    expect(element.type).not.toBe(CaseEditForm);
  });
});
