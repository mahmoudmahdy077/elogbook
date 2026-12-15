import { describe, it, expect } from 'vitest';
import { correctionStatusForEdit } from '../case-status';

describe('correctionStatusForEdit (S1 loop 1)', () => {
  it('sends a rejected case back to draft so the edit passes the state guard', () => {
    expect(correctionStatusForEdit('rejected')).toBe('draft');
  });

  it('leaves draft edits without a status change', () => {
    expect(correctionStatusForEdit('draft')).toBeUndefined();
    expect(correctionStatusForEdit(null)).toBeUndefined();
    expect(correctionStatusForEdit(undefined)).toBeUndefined();
  });

  it('never invents a status for pending or approved rows', () => {
    expect(correctionStatusForEdit('pending')).toBeUndefined();
    expect(correctionStatusForEdit('approved')).toBeUndefined();
  });
});
