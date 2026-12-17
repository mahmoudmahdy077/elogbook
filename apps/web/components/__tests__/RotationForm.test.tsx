import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const update = vi.fn(async (_row: Record<string, unknown>) => ({ error: null }));
const insert = vi.fn(async (_row: Record<string, unknown>) => ({ error: null }));
const eq = vi.fn();

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                order: async () => ({ data: [{ id: 'sup-1', full_name: 'Dr Sup' }], error: null }),
              }),
            }),
          }),
        };
      }
      return {
        insert,
        update: (row: Record<string, unknown>) => {
          update(row);
          return {
            eq: (col: string, val: string) => {
              eq(col, val);
              return {
                eq: async (col2: string, val2: string) => {
                  eq(col2, val2);
                  return { error: null };
                },
              };
            },
          };
        },
      };
    },
  }),
}));

import RotationForm from '../RotationForm';

describe('RotationForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a new rotation with trimmed fields', async () => {
    const onClose = vi.fn();
    render(
      <RotationForm isOpen onClose={onClose} tenantId="tenant-1" residentId="res-1" />,
    );
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: '  ICU ' } });
    fireEvent.change(screen.getByLabelText(/Specialty/), { target: { value: 'Critical Care' } });
    fireEvent.change(screen.getByLabelText(/Start Date/), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText(/End Date/), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText(/Site/), { target: { value: 'Hospital A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Rotation' }));

    await waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    expect(insert).toHaveBeenCalledWith({
      tenant_id: 'tenant-1',
      resident_id: 'res-1',
      title: 'ICU',
      specialty: 'Critical Care',
      start_date: '2026-12-01',
      end_date: '2026-12-31',
      site: 'Hospital A',
      supervisor_id: null,
    });
    expect(update).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('prefills and updates an existing rotation scoped to the tenant', async () => {
    const onClose = vi.fn();
    render(
      <RotationForm
        isOpen
        onClose={onClose}
        tenantId="tenant-1"
        rotation={{
          id: 'rot-1',
          title: 'Cardiology',
          specialty: 'Cardio',
          start_date: '2026-12-05',
          end_date: '2026-12-20',
          site: 'Heart Center',
          resident_id: 'res-7',
          supervisor_id: 'sup-1',
        }}
      />,
    );
    expect((screen.getByLabelText(/Title/) as HTMLInputElement).value).toBe('Cardiology');
    expect(screen.getByText('Edit Rotation')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Cardiology Wards' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith({
      tenant_id: 'tenant-1',
      resident_id: 'res-7',
      title: 'Cardiology Wards',
      specialty: 'Cardio',
      start_date: '2026-12-05',
      end_date: '2026-12-20',
      site: 'Heart Center',
      supervisor_id: 'sup-1',
    });
    expect(eq).toHaveBeenCalledWith('id', 'rot-1');
    expect(eq).toHaveBeenCalledWith('tenant_id', 'tenant-1');
    expect(insert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('shows a validation error when the end date is before the start date', async () => {
    render(<RotationForm isOpen onClose={vi.fn()} tenantId="tenant-1" residentId="res-1" />);
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'ICU' } });
    fireEvent.change(screen.getByLabelText(/Start Date/), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByLabelText(/End Date/), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Rotation' }));
    expect(await screen.findByText('End date must be on or after start date.')).toBeTruthy();
    expect(insert).not.toHaveBeenCalled();
  });
});
