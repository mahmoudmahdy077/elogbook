#!/usr/bin/env node
/**
 * S3-L8: summarize real-user Web Vitals log lines into p50/p75/p95 per page
 * category so the S3-L4 telemetry can be checked against CWV thresholds
 * without a new database table or paid log sink.
 *
 * Input: text containing platform log lines with the marker `[web-vital]`
 * followed by the JSON line written by /api/metrics/vitals.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const WEB_VITAL_NAMES = ['LCP', 'INP', 'CLS', 'TTFB', 'FCP'];
export const PAGE_CATEGORIES = ['public', 'platform', 'authenticated', 'other'];
export const THRESHOLDS = {
  LCP: { good: 2500, poor: 4000 },
  INP: { good: 200, poor: 500 },
  CLS: { good: 0.1, poor: 0.25 },
  TTFB: { good: 800, poor: 1800 },
  FCP: { good: 1800, poor: 3000 },
};
export const MAX_VALUE = 600_000;
export const DEFAULT_MIN_SAMPLES = 20;
const MARKER = '[web-vital]';

export function parseVitalLine(line) {
  if (typeof line !== 'string') return null;
  const markerAt = line.indexOf(MARKER);
  if (markerAt === -1) return null;
  let parsed;
  try {
    parsed = JSON.parse(line.slice(markerAt + MARKER.length).trim());
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const { name, value, category } = parsed;
  if (!WEB_VITAL_NAMES.includes(name)) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_VALUE) return null;
  if (!PAGE_CATEGORIES.includes(category)) return null;
  return { name, value, category };
}

export function summarizeLogText(text) {
  const samples = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const sample = parseVitalLine(line);
    if (sample) samples.push(sample);
  }
  return samples;
}

export function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('percentile requires at least one value');
  }
  if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0 || p > 100) {
    throw new Error('percentile p must be in (0, 100]');
  }
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

export function rateP75(name, p75) {
  const { good, poor } = THRESHOLDS[name];
  if (p75 <= good) return 'good';
  if (p75 <= poor) return 'needs-improvement';
  return 'poor';
}

export function summarizeSamples(samples, { minSamples = DEFAULT_MIN_SAMPLES } = {}) {
  const groups = new Map();
  for (const sample of samples) {
    const category = groups.get(sample.category) ?? new Map();
    const values = category.get(sample.name) ?? [];
    values.push(sample.value);
    category.set(sample.name, values);
    groups.set(sample.category, category);
  }

  const summary = [];
  for (const category of PAGE_CATEGORIES) {
    const metrics = groups.get(category);
    if (!metrics) continue;
    for (const name of WEB_VITAL_NAMES) {
      const values = metrics.get(name);
      if (!values || values.length === 0) continue;
      const p75 = percentile(values, 75);
      const rating = rateP75(name, p75);
      const sufficient = values.length >= minSamples;
      summary.push({
        category,
        name,
        count: values.length,
        p50: percentile(values, 50),
        p75,
        p95: percentile(values, 95),
        rating,
        sufficient,
        status: !sufficient ? 'insufficient' : rating === 'good' ? 'pass' : 'warn',
      });
    }
  }
  return summary;
}

function formatValue(name, value) {
  if (name === 'CLS') return value.toFixed(3);
  return `${Math.round(value)}ms`;
}

export function formatReport(rows, { minSamples = DEFAULT_MIN_SAMPLES } = {}) {
  if (!rows || rows.length === 0) return 'No [web-vital] samples found.';
  const header = ['Category', 'Metric', 'Count', 'p50', 'p75', 'p95', 'Rating', 'Status'];
  const body = rows.map((row) => [
    row.category,
    row.name,
    String(row.count),
    formatValue(row.name, row.p50),
    formatValue(row.name, row.p75),
    formatValue(row.name, row.p95),
    row.rating,
    row.sufficient ? row.status.toUpperCase() : `INSUFFICIENT (<${minSamples})`,
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((r) => r[i].length)));
  const fmt = (cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd();
  return [
    `Web Vitals p75 report (min samples per group: ${minSamples})`,
    fmt(header),
    fmt(widths.map((w) => '-'.repeat(w))),
    ...body.map(fmt),
  ].join('\n');
}

export function parseVitalsArgs(argv) {
  const options = { file: null, json: false, minSamples: DEFAULT_MIN_SAMPLES, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      options.json = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--file' || arg.startsWith('--file=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      if (!value) throw new Error('--file requires a path');
      options.file = value;
    } else if (arg === '--min-samples' || arg.startsWith('--min-samples=')) {
      const raw = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed) || parsed < 1) {
        throw new Error('--min-samples requires a positive integer');
      }
      options.minSamples = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

const USAGE = `Usage: node apps/web/scripts/summarize-vitals.mjs [--file <path>] [--json] [--min-samples <n>]
Reads platform log lines containing [web-vital] JSON from a file or stdin.`;

export function runVitals(argv, stdinText) {
  let options;
  try {
    options = parseVitalsArgs(argv);
  } catch (error) {
    return { exitCode: 1, stdout: '', stderr: `${error.message}\n${USAGE}` };
  }
  if (options.help) return { exitCode: 0, stdout: USAGE, stderr: '' };
  let text = stdinText;
  if (options.file) {
    try {
      text = readFileSync(options.file, 'utf8');
    } catch (error) {
      return { exitCode: 1, stdout: '', stderr: `Cannot read ${options.file}: ${error.message}` };
    }
  }
  const samples = summarizeLogText(text ?? '');
  if (samples.length === 0) {
    return { exitCode: 2, stdout: '', stderr: 'No valid [web-vital] samples found.' };
  }
  const rows = summarizeSamples(samples, { minSamples: options.minSamples });
  const stdout = options.json
    ? JSON.stringify({ minSamples: options.minSamples, totalSamples: samples.length, rows }, null, 2)
    : formatReport(rows, { minSamples: options.minSamples });
  return { exitCode: 0, stdout, stderr: '' };
}

function main() {
  const result = runVitals(process.argv.slice(2), readFileSync(0, 'utf8'));
  if (result.stdout) process.stdout.write(`${result.stdout}\n`);
  if (result.stderr) process.stderr.write(`${result.stderr}\n`);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
