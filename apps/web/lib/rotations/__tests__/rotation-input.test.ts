import { describe, it, expect } from 'vitest';
import { validateRotationInput, buildRotationPayload, canManageRotations } from '../rotation-input';

const base = {
  title: '  Internal Medicine  ',
  specialty: '  IM ',
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  site: '  Cairo Hospital ',
  supervisorId: 'sup-1',
  residentId: 'res-1',
};

describe('validateRotationInput', () => {
  it('returns null for a valid rotation', () => {
    expect(validateRotationInput(base)).toBeNull();
  });

  it('requires a title, start date and end date', () => {
    expect(validateRotationInput({ ...base, title: '   ' })).toBe('Title is required.');
    expect(validateRotationInput({ ...base, startDate: '' })).toBe('Start date is required.');
    expect(validateRotationInput({ ...base, endDate: '' })).toBe('End date is required.');
  });

  it('rejects an end date before the start date and allows a single-day rotation', () => {
    expect(validateRotationInput({ ...base, endDate: '2026-11-30' })).toBe(
      'End date must be on or after start date.',
    );
    expect(validateRotationInput({ ...base, endDate: base.startDate })).toBeNull();
  });

  it('requires a resident when creating a rotation', () => {
    expect(validateRotationInput({ ...base, residentId: '' })).toBe('Resident is required.');
    expect(validateRotationInput({ ...base, residentId: '' }, { requireResident: false })).toBeNull();
  });
});

describe('buildRotationPayload', () => {
  it('trims fields and maps blanks to null', () => {
    expect(buildRotationPayload({ ...base, site: '   ', supervisorId: '', tenantId: 't1', residentId: 'res-1' })).toEqual({
      tenant_id: 't1',
      resident_id: 'res-1',
      title: 'Internal Medicine',
      specialty: 'IM',
      start_date: '2026-12-01',
      end_date: '2026-12-31',
      site: null,
      supervisor_id: null,
    });
  });

  it('keeps a resident id passed for an edit and throws without one', () => {
    expect(buildRotationPayload({ ...base, tenantId: 't1', residentId: 'res-9' }).resident_id).toBe('res-9');
    expect(() => buildRotationPayload({ ...base, tenantId: 't1', residentId: '' })).toThrow('Resident is required.');
  });
});

describe('canManageRotations', () => {
  it('allows director-level roles only', () => {
    expect(canManageRotations('director')).toBe(true);
    expect(canManageRotations('institution_admin')).toBe(true);
    expect(canManageRotations('admin')).toBe(true);
    expect(canManageRotations('supervisor')).toBe(false);
    expect(canManageRotations('resident')).toBe(false);
  });
});
