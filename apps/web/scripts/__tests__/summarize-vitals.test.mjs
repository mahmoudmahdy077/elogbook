import { describe, it, expect } from 'vitest';
import {
  formatReport,
  parseVitalLine,
  parseVitalsArgs,
  percentile,
  runVitals,
  summarizeLogText,
  summarizeSamples,
} from '../summarize-vitals.mjs';

const line = (name, value, category) =>
  `2026-12-19T07:00:00.000Z [web-vital] ${JSON.stringify({ name, value, rating: 'good', category, receivedAt: '2026-12-19T07:00:00.000Z' })}`;

describe('summarize-vitals', () => {
  it('parses a marked log line and drops extra fields', () => {
    expect(parseVitalLine(line('LCP', 1800.4, 'authenticated'))).toEqual({
      name: 'LCP',
      value: 1800.4,
      category: 'authenticated',
    });
  });

  it('rejects unmarked, malformed, unknown or out-of-range lines', () => {
    expect(parseVitalLine('2026-12-19 INFO unrelated')).toBeNull();
    expect(parseVitalLine('[web-vital] {not json')).toBeNull();
    expect(parseVitalLine(line('FID', 10, 'public'))).toBeNull();
    expect(parseVitalLine(line('LCP', -1, 'public'))).toBeNull();
    expect(parseVitalLine(line('LCP', 600001, 'public'))).toBeNull();
    expect(parseVitalLine(line('LCP', Number.NaN, 'public'))).toBeNull();
    expect(parseVitalLine(line('LCP', 100, 'tenant-slug'))).toBeNull();
  });

  it('collects only valid samples from mixed log text', () => {
    const text = ['noise', line('LCP', 2000, 'public'), 'bad [web-vital] {', line('CLS', 0.05, 'public')].join('\n');
    expect(summarizeLogText(text)).toHaveLength(2);
    expect(summarizeLogText('')).toEqual([]);
  });

  it('computes nearest-rank percentiles', () => {
    const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(values, 50)).toBe(50);
    expect(percentile(values, 75)).toBe(80);
    expect(percentile(values, 95)).toBe(100);
    expect(percentile([42], 75)).toBe(42);
    expect(() => percentile([], 75)).toThrow();
    expect(() => percentile([1], 0)).toThrow();
    expect(() => percentile([1], 101)).toThrow();
  });

  it('summarizes groups with pass, warn and insufficient status', () => {
    const samples = [];
    for (let i = 1; i <= 20; i += 1) samples.push({ name: 'LCP', value: 1000 + i * 50, category: 'authenticated' });
    for (let i = 1; i <= 4; i += 1) samples.push({ name: 'CLS', value: 0.2, category: 'public' });
    const rows = summarizeSamples(samples, { minSamples: 20 });
    expect(rows).toHaveLength(2);
    const auth = rows.find((r) => r.category === 'authenticated');
    expect(auth.count).toBe(20);
    expect(auth.p50).toBe(1500);
    expect(auth.p75).toBe(1750);
    expect(auth.rating).toBe('good');
    expect(auth.status).toBe('pass');
    const pub = rows.find((r) => r.category === 'public');
    expect(pub.rating).toBe('needs-improvement');
    expect(pub.sufficient).toBe(false);
    expect(pub.status).toBe('insufficient');
  });

  it('marks poor p75 as warn when enough samples exist', () => {
    const samples = Array.from({ length: 20 }, () => ({ name: 'LCP', value: 5000, category: 'platform' }));
    const [row] = summarizeSamples(samples);
    expect(row.rating).toBe('poor');
    expect(row.status).toBe('warn');
    expect(row.sufficient).toBe(true);
  });

  it('uses good threshold inclusively at the boundary', () => {
    const samples = Array.from({ length: 20 }, () => ({ name: 'LCP', value: 2500, category: 'public' }));
    expect(summarizeSamples(samples)[0].rating).toBe('good');
    const over = Array.from({ length: 20 }, () => ({ name: 'LCP', value: 2501, category: 'public' }));
    expect(summarizeSamples(over)[0].rating).toBe('needs-improvement');
  });

  it('formats a readable table with units and insufficient note', () => {
    const rows = summarizeSamples(
      [
        { name: 'LCP', value: 1200, category: 'public' },
        { name: 'CLS', value: 0.05, category: 'public' },
      ],
      { minSamples: 20 },
    );
    const report = formatReport(rows, { minSamples: 20 });
    expect(report).toContain('Web Vitals p75 report (min samples per group: 20)');
    expect(report).toContain('1200ms');
    expect(report).toContain('0.050');
    expect(report).toContain('INSUFFICIENT (<20)');
    expect(formatReport([])).toBe('No [web-vital] samples found.');
  });

  it('parses CLI arguments and validates values', () => {
    expect(parseVitalsArgs([])).toEqual({ file: null, json: false, minSamples: 20, help: false });
    expect(parseVitalsArgs(['--json', '--min-samples=50', '--file', 'vitals.log'])).toEqual({
      file: 'vitals.log',
      json: true,
      minSamples: 50,
      help: false,
    });
    expect(() => parseVitalsArgs(['--min-samples', '0'])).toThrow();
    expect(() => parseVitalsArgs(['--file'])).toThrow();
    expect(() => parseVitalsArgs(['--bogus'])).toThrow();
  });

  it('runs from provided stdin text and reports empty input', () => {
    const input = [line('TTFB', 400, 'public'), line('TTFB', 900, 'public')].join('\n');
    const ok = runVitals(['--json'], input);
    expect(ok.exitCode).toBe(0);
    const parsed = JSON.parse(ok.stdout);
    expect(parsed.totalSamples).toBe(2);
    expect(parsed.rows[0].name).toBe('TTFB');
    expect(parsed.rows[0].p75).toBe(900);
    expect(runVitals([], 'nothing here').exitCode).toBe(2);
    expect(runVitals(['--help'], '').exitCode).toBe(0);
  });
});
