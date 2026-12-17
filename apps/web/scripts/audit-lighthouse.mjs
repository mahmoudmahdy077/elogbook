#!/usr/bin/env node
/**
 * S3-L5 — Lighthouse public-page audit and budget gate.
 *
 * Runs Lighthouse (desktop preset) against the unauthenticated public pages of a
 * local production build, takes the median category score across runs, and
 * fails when a page drops below its configured floor. Performance below the E5
 * target is reported as a warning until the pages are optimized.
 *
 * Usage: node apps/web/scripts/audit-lighthouse.mjs [--base-url <url>] [--budgets <file>]
 *        [--out-dir <dir>] [--runs <n>] [--lighthouse-bin <path>]
 * Defaults: http://localhost:3000, apps/web/lighthouse-budgets.json,
 * apps/web/.lighthouse, runs from the budgets file, and `npx lighthouse@13.0.1`.
 *
 * Set CHROME_PATH when Chrome/Chromium is not on the default search path.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(scriptDir, '..');
export const LIGHTHOUSE_VERSION = '13.0.1';
export const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) throw new Error('median requires at least one value');
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Collapse per-run Lighthouse category scores (0..1) into integer 0-100 medians.
 * @param {Array<Record<string, number|null>>} runs
 * @returns {Record<string, number>}
 */
export function summarizeRuns(runs) {
  if (!Array.isArray(runs) || runs.length === 0) {
    throw new Error('summarizeRuns requires at least one run');
  }
  const summary = {};
  for (const category of CATEGORIES) {
    const scores = runs.map((run) => {
      const score = run?.[category];
      if (typeof score !== 'number' || Number.isNaN(score)) {
        throw new Error(`Lighthouse run missing numeric "${category}" category score`);
      }
      return Math.round(score * 100);
    });
    summary[category] = Math.round(median(scores));
  }
  return summary;
}

/**
 * Evaluate one page's median scores against budgets.
 * @param {Record<string, number>} scores
 * @param {Record<string, { min?: number, target?: number }>} budgets
 */
export function evaluatePage(scores, budgets) {
  const failures = [];
  const warnings = [];
  for (const category of CATEGORIES) {
    const budget = budgets?.[category];
    if (!budget || typeof budget.min !== 'number') continue;
    const score = scores?.[category];
    if (typeof score !== 'number' || Number.isNaN(score)) {
      failures.push(`${category}: missing score (floor ${budget.min})`);
      continue;
    }
    if (score < budget.min) {
      failures.push(`${category}: ${score} below floor ${budget.min}`);
    } else if (typeof budget.target === 'number' && score < budget.target) {
      warnings.push(`${category}: ${score} below target ${budget.target}`);
    }
  }
  return { ok: failures.length === 0, failures, warnings };
}

export function evaluateResults(results, budgets) {
  const failures = [];
  const warnings = [];
  for (const result of results) {
    const verdict = evaluatePage(result.scores, budgets);
    for (const failure of verdict.failures) failures.push(`${result.page}: ${failure}`);
    for (const warning of verdict.warnings) warnings.push(`${result.page}: ${warning}`);
  }
  return { ok: failures.length === 0, failures, warnings };
}

export function formatReport(results, evaluation) {
  const header =
    'Page'.padEnd(12) +
    'Perf'.padStart(6) +
    'A11y'.padStart(6) +
    'BP'.padStart(6) +
    'SEO'.padStart(6) +
    '  Status';
  const lines = [header, '-'.repeat(header.length)];
  for (const result of results) {
    const verdict = evaluatePage(result.scores, evaluation.budgets);
    const status = !verdict.ok ? 'FAIL' : verdict.warnings.length > 0 ? 'WARN' : 'PASS';
    lines.push(
      result.page.padEnd(12) +
        String(result.scores.performance).padStart(6) +
        String(result.scores.accessibility).padStart(6) +
        String(result.scores['best-practices']).padStart(6) +
        String(result.scores.seo).padStart(6) +
        '  ' +
        status,
    );
  }
  lines.push('-'.repeat(header.length));
  if (evaluation.ok) {
    lines.push(
      `Lighthouse public pages: PASS (${results.length} pages within floors` +
        (evaluation.warnings.length > 0 ? `, ${evaluation.warnings.length} below E5 target)` : ')'),
    );
  } else {
    lines.push(
      `Lighthouse public pages: FAIL (${evaluation.failures.length} problem${evaluation.failures.length === 1 ? '' : 's'})`,
    );
    for (const failure of evaluation.failures) lines.push(`  - ${failure}`);
  }
  for (const warning of evaluation.warnings) lines.push(`  ! ${warning}`);
  return lines.join('\n');
}

export function buildLighthouseArgs(url, reportPath, preset = 'desktop') {
  return [
    url,
    `--preset=${preset}`,
    '--output=json',
    `--output-path=${reportPath}`,
    '--only-categories=performance,accessibility,best-practices,seo',
    '--chrome-flags=--headless=new --no-sandbox --disable-dev-shm-usage',
    '--quiet',
  ];
}

export function pageFileSlug(page) {
  if (page === '/') return 'home';
  return page.replace(/^\/+/, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
}

export function parseArgs(argv) {
  let baseUrl = 'http://localhost:3000';
  let budgetsFile = join(webRoot, 'lighthouse-budgets.json');
  let outDir = join(webRoot, '.lighthouse');
  let runsOverride = null;
  let lighthouseBin = process.env.LIGHTHOUSE_BIN || null;
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const arg = eq > 0 ? raw.slice(0, eq) : raw;
    let inline = eq > 0 ? raw.slice(eq + 1) : null;
    const value = () => {
      if (inline !== null) return inline;
      inline = null;
      return argv[++i] ?? '';
    };
    if (arg === '--base-url') baseUrl = value() || baseUrl;
    else if (arg === '--budgets') budgetsFile = resolve(value());
    else if (arg === '--out-dir') outDir = resolve(value());
    else if (arg === '--runs') runsOverride = Number(value());
    else if (arg === '--lighthouse-bin') lighthouseBin = resolve(value());
    else throw new Error(`Unknown argument: ${raw}`);
  }
  return { baseUrl, budgetsFile, outDir, runsOverride, lighthouseBin };
}

function runLighthouse(url, reportPath, preset, lighthouseBin) {
  const args = buildLighthouseArgs(url, reportPath, preset);
  const command = lighthouseBin || 'npx';
  const commandArgs = lighthouseBin
    ? args
    : ['--yes', `--package=lighthouse@${LIGHTHOUSE_VERSION}`, 'lighthouse', ...args];
  const result = spawnSync(command, commandArgs, {
    encoding: 'utf8',
    timeout: 240_000,
    env: process.env,
  });
  if (result.error) throw new Error(`Failed to launch Lighthouse: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = `${result.stderr || ''}\n${result.stdout || ''}`.trim().split('\n').slice(-8).join('\n');
    throw new Error(`Lighthouse exited ${result.status} for ${url}\n${detail}`);
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const categories = {};
  for (const category of CATEGORIES) {
    const score = report.categories?.[category]?.score;
    if (typeof score !== 'number') {
      throw new Error(`Lighthouse report for ${url} has no "${category}" category`);
    }
    categories[category] = score;
  }
  return categories;
}

function main() {
  try {
    const { baseUrl, budgetsFile, outDir, runsOverride, lighthouseBin } = parseArgs(process.argv.slice(2));
    if (!existsSync(budgetsFile)) throw new Error(`Budgets file not found: ${budgetsFile}`);
    const config = JSON.parse(readFileSync(budgetsFile, 'utf8'));
    const runs = runsOverride ?? config.runs ?? 1;
    if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer');
    const preset = config.preset || 'desktop';
    const pages = config.pages || [];
    if (pages.length === 0) throw new Error('Budgets file lists no pages');

    mkdirSync(outDir, { recursive: true });
    const results = [];
    for (const page of pages) {
      const url = new URL(page, baseUrl).toString();
      const categoryRuns = [];
      for (let run = 1; run <= runs; run += 1) {
        const reportPath = join(outDir, `${pageFileSlug(page)}-run${run}.json`);
        process.stdout.write(`Lighthouse ${url} run ${run}/${runs} ... `);
        categoryRuns.push(runLighthouse(url, reportPath, preset, lighthouseBin));
        process.stdout.write('done\n');
      }
      const scores = summarizeRuns(categoryRuns);
      const rawRunsPath = join(outDir, `${pageFileSlug(page)}-scores.json`);
      writeFileSync(rawRunsPath, JSON.stringify({ page, url, runs: categoryRuns, scores }, null, 2));
      results.push({ page, url, scores });
    }

    const evaluation = { ...evaluateResults(results, config.budgets), budgets: config.budgets };
    console.log('');
    console.log(formatReport(results, evaluation));
    const summaryPath = join(outDir, 'summary.json');
    writeFileSync(
      summaryPath,
      JSON.stringify(
        { baseUrl, preset, runs, generatedAt: new Date().toISOString(), results, evaluation },
        null,
        2,
      ),
    );
    process.exit(evaluation.ok ? 0 : 1);
  } catch (error) {
    console.error(`audit-lighthouse: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
