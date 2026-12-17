import { describe, it, expect } from 'vitest';
import {
  buildLighthouseArgs,
  evaluatePage,
  evaluateResults,
  formatReport,
  median,
  pageFileSlug,
  parseArgs,
  summarizeRuns,
} from '../audit-lighthouse.mjs';

const budgets = {
  performance: { min: 60, target: 90 },
  accessibility: { min: 95 },
  'best-practices': { min: 90 },
  seo: { min: 90 },
};

const goodScores = { performance: 92, accessibility: 100, 'best-practices': 96, seo: 92 };

describe('audit-lighthouse', () => {
  it('computes medians for odd and even run counts', () => {
    expect(median([70, 90, 80])).toBe(80);
    expect(median([60, 100])).toBe(80);
    expect(() => median([])).toThrow();
  });

  it('summarizes per-run Lighthouse scores (0..1) into integer 0-100 medians', () => {
    const summary = summarizeRuns([
      { performance: 0.7, accessibility: 1, 'best-practices': 0.96, seo: 0.92 },
      { performance: 0.9, accessibility: 1, 'best-practices': 1, seo: 0.92 },
      { performance: 0.8, accessibility: 0.96, 'best-practices': 0.96, seo: 1 },
    ]);
    expect(summary).toEqual({ performance: 80, accessibility: 100, 'best-practices': 96, seo: 92 });
  });

  it('fails when a run is missing a category score', () => {
    expect(() =>
      summarizeRuns([{ performance: 0.9, accessibility: 1, seo: 1 }]),
    ).toThrow(/best-practices/);
  });

  it('passes pages above floors and warns when performance is below the E5 target', () => {
    expect(evaluatePage(goodScores, budgets)).toEqual({ ok: true, failures: [], warnings: [] });
    const belowTarget = evaluatePage({ ...goodScores, performance: 70 }, budgets);
    expect(belowTarget.ok).toBe(true);
    expect(belowTarget.warnings).toEqual(['performance: 70 below target 90']);
  });

  it('fails pages below a floor and missing scores', () => {
    const hardFail = evaluatePage({ ...goodScores, accessibility: 91, seo: 80 }, budgets);
    expect(hardFail.ok).toBe(false);
    expect(hardFail.failures).toEqual([
      'accessibility: 91 below floor 95',
      'seo: 80 below floor 90',
    ]);
    const missing = evaluatePage({ performance: 90 }, budgets);
    expect(missing.ok).toBe(false);
    expect(missing.failures.length).toBe(3);
  });

  it('aggregates page results and reports failures with page names', () => {
    const results = [
      { page: '/', scores: goodScores },
      { page: '/pricing', scores: { ...goodScores, performance: 70 } },
      { page: '/contact', scores: { ...goodScores, performance: 70, accessibility: 88 } },
    ];
    const evaluation = { ...evaluateResults(results, budgets), budgets };
    expect(evaluation.ok).toBe(false);
    expect(evaluation.failures).toEqual(['/contact: accessibility: 88 below floor 95']);
    expect(evaluation.warnings).toEqual([
      '/pricing: performance: 70 below target 90',
      '/contact: performance: 70 below target 90',
    ]);
    const report = formatReport(results, evaluation);
    expect(report).toContain('Lighthouse public pages: FAIL (1 problem)');
    expect(report).toContain('/contact: accessibility: 88 below floor 95');
    expect(report).toContain('WARN');
  });

  it('builds deterministic Lighthouse CLI arguments and safe file slugs', () => {
    const args = buildLighthouseArgs('http://localhost:3000/login', '/tmp/out.json');
    expect(args).toContain('--preset=desktop');
    expect(args).toContain('--output=json');
    expect(args).toContain('--output-path=/tmp/out.json');
    expect(args).toContain('--only-categories=performance,accessibility,best-practices,seo');
    expect(pageFileSlug('/')).toBe('home');
    expect(pageFileSlug('/login')).toBe('login');
  });

  it('accepts both space-separated and --flag=value arguments', () => {
    const parsed = parseArgs([
      '--base-url=http://localhost:3100',
      '--runs',
      '2',
      '--out-dir=/tmp/out',
    ]);
    expect(parsed.baseUrl).toBe('http://localhost:3100');
    expect(parsed.runsOverride).toBe(2);
    expect(parsed.outDir).toBe('/tmp/out');
    expect(() => parseArgs(['--bogus'])).toThrow(/Unknown argument/);
  });
});
