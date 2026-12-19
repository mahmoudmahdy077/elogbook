import { describe, it, expect } from 'vitest';
import {
  describeThemeRevision,
  formatThemeRevisionDate,
  isCurrentThemeRevision,
  parseThemeRevisionRows,
  sanitizeThemeConfig,
} from '../theme-revisions';

describe('parseThemeRevisionRows', () => {
  it('keeps valid rows newest first and caps the list', () => {
    const rows = [
      { id: 'r1', version: 1, created_at: '2026-12-01T10:00:00Z', config: { primary_color: '#111111' } },
      { id: 'r3', version: 3, created_at: '2026-12-03T10:00:00Z', config: { primary_color: '#333333' } },
      { id: 'r2', version: 2, created_at: '2026-12-02T10:00:00Z', config: { primary_color: '#222222' } },
    ];
    const parsed = parseThemeRevisionRows(rows, 2);
    expect(parsed.map((r) => r.version)).toEqual([3, 2]);
    expect(parsed[0]).toEqual({
      id: 'r3',
      version: 3,
      createdAt: '2026-12-03T10:00:00Z',
      config: { primary_color: '#333333' },
    });
  });

  it('drops malformed rows and unknown or non-string config keys', () => {
    const rows = [
      null,
      { id: '', version: 1, created_at: '2026-12-01T10:00:00Z', config: {} },
      { id: 'bad-version', version: 0, created_at: '2026-12-01T10:00:00Z', config: {} },
      { id: 'frac', version: 1.5, created_at: '2026-12-01T10:00:00Z', config: {} },
      { id: 'no-date', version: 1, config: {} },
      {
        id: 'ok',
        version: 4,
        created_at: '2026-12-04T10:00:00Z',
        config: {
          primary_color: ' #007AFF ',
          logo_url: 'https://example.com/logo.png',
          custom_css: 'body{display:none}',
          footer_text: 123,
          density: null,
        },
      },
    ];
    const parsed = parseThemeRevisionRows(rows);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].config).toEqual({
      primary_color: '#007AFF',
      logo_url: 'https://example.com/logo.png',
    });
  });

  it('returns an empty list for non-arrays', () => {
    expect(parseThemeRevisionRows(null)).toEqual([]);
    expect(parseThemeRevisionRows({})).toEqual([]);
  });
});

describe('sanitizeThemeConfig', () => {
  it('trims values and drops empty strings', () => {
    expect(
      sanitizeThemeConfig({
        institution_name: '  Cairo Ortho  ',
        footer_text: '   ',
        primary_color: '#123456',
      }),
    ).toEqual({ institution_name: 'Cairo Ortho', primary_color: '#123456' });
  });
});

describe('isCurrentThemeRevision', () => {
  it('ignores unknown keys and whitespace', () => {
    expect(
      isCurrentThemeRevision(
        { primary_color: ' #007AFF ', institution_name: 'Demo' },
        { primary_color: '#007AFF', institution_name: 'Demo', unstable_extra: 'x' },
      ),
    ).toBe(true);
    expect(isCurrentThemeRevision({ primary_color: '#007AFF' }, { primary_color: '#0A84FF' })).toBe(false);
  });
});

describe('describeThemeRevision', () => {
  it('summarizes known fields without revealing full logo URLs', () => {
    expect(
      describeThemeRevision({
        institution_name: 'Cairo Ortho',
        primary_color: '#007AFF',
        logo_url: 'https://cdn.example.com/private/path/logo.png?token=abc',
        footer_text: 'Powered by Demo',
      }),
    ).toBe('name "Cairo Ortho" · color #007AFF · logo cdn.example.com · footer "Powered by Demo"');
  });

  it('truncates long text and handles empty configs', () => {
    const long = 'x'.repeat(60);
    expect(describeThemeRevision({ footer_text: long })).toContain('…');
    expect(describeThemeRevision({})).toBe('No custom values');
    expect(describeThemeRevision({ logo_url: 'not a url' })).toBe('logo set');
  });
});

describe('formatThemeRevisionDate', () => {
  it('formats valid ISO timestamps in UTC and labels invalid ones', () => {
    expect(formatThemeRevisionDate('2026-12-18T09:05:00Z')).toBe('2026-12-18 09:05 UTC');
    expect(formatThemeRevisionDate('not-a-date')).toBe('Unknown date');
  });
});
