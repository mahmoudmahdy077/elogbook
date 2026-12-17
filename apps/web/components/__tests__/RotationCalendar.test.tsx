import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
}));

const deleteEq2 = vi.fn(async () => ({ error: null }));
const deleteEq1 = vi.fn(() => ({ eq: deleteEq2 }));
const deleteMock = vi.fn(() => ({ eq: deleteEq1 }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) =>
      table === 'profiles'
        ? {
            select: () => ({
              eq: () => ({
                in: () => ({ order: async () => ({ data: [], error: null }) }),
              }),
            }),
          }
        : { delete: deleteMock },
  }),
}));

import RotationCalendar from '../RotationCalendar';

function isoToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const ROTATION = {
  id: 'rot-1',
  title: 'Cardiology',
  specialty: 'Cardio',
  start_date: isoToday(),
  end_date: isoToday(),
  site: 'Heart Center',
  resident_id: 'res-1',
  supervisor_id: 'sup-1',
  profiles: { full_name: 'Dr One' },
};

describe('RotationCalendar edit/cancel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('confirm', vi.fn(() => true));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hides edit and cancel actions from users who cannot manage rotations', () => {
    render(
      <RotationCalendar tenantId="t1" rotations={[ROTATION]} tenantSlug="demo" canEdit={false} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Cardiology/ }));
    expect(screen.queryByRole('button', { name: 'Edit Rotation' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel Rotation' })).toBeNull();
  });

  it('offers edit and cancels a rotation scoped to the tenant', async () => {
    render(
      <RotationCalendar tenantId="t1" rotations={[ROTATION]} tenantSlug="demo" canEdit />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Cardiology/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Rotation' }));
    expect(await screen.findByText('Edit Rotation')).toBeTruthy();
    expect(screen.getByDisplayValue('Cardiology')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByRole('button', { name: /Cardiology/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Rotation' }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalledTimes(1));
    expect(deleteEq1).toHaveBeenCalledWith('id', 'rot-1');
    expect(deleteEq2).toHaveBeenCalledWith('tenant_id', 't1');
    expect(refresh).toHaveBeenCalled();
  });
});
