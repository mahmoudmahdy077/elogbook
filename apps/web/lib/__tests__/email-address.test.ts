import { describe, it, expect } from 'vitest';
import { isEmailAddress, normalizeEmailAddress } from '../email-address';

describe('email address validation', () => {
  it('accepts ordinary addresses', () => {
    expect(isEmailAddress('doctor@hospital.org')).toBe(true);
    expect(isEmailAddress('first.last+tag@sub.example.co.uk')).toBe(true);
  });

  it('rejects malformed addresses', () => {
    for (const value of [
      '',
      'no-at-sign',
      '@example.org',
      'user@',
      'user@@example.org',
      'user@example',
      'user@.example.org',
      'user@example..org',
      'user name@example.org',
      'user@exam ple.org',
    ]) {
      expect(isEmailAddress(value), value).toBe(false);
    }
  });

  it('rejects over-long parts and addresses', () => {
    expect(isEmailAddress(`${'a'.repeat(65)}@example.org`)).toBe(false);
    expect(isEmailAddress(`${'a'.repeat(250)}@example.org`)).toBe(false);
    expect(isEmailAddress(`a@${'b'.repeat(64)}.org`)).toBe(false);
  });

  it('stays linear on the adversarial string that tripped the old regex', () => {
    // CodeQL's counterexample shape: many repetitions of "!." after "!@".
    const attack = `!@!${'!.'.repeat(20_000)}`;
    const started = Date.now();
    expect(isEmailAddress(attack)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('normalizes case and surrounding whitespace', () => {
    expect(normalizeEmailAddress('  Doctor@Hospital.ORG ')).toBe('doctor@hospital.org');
  });
});
