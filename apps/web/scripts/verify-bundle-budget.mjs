#!/usr/bin/env node
/**
 * S3-L3 — first-load JavaScript budget gate.
 *
 * Reads the client reference manifests emitted by `next build` and sums the
 * unique JS chunks a route loads on first visit (layouts + page + shared
 * error/not-found segments). Fails when any route exceeds its configured raw
 * byte budget or when a required route disappears from the build.
 *
 * Usage: node apps/web/scripts/verify-bundle-budget.mjs [--next-dir <dir>] [--budgets <file>]
 * Defaults: apps/web/.next and apps/web/perf-budgets.json (relative to this script).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(scriptDir, '..');

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('_client-reference-manifest.js')) out.push(full);
  }
  return out;
}

export function parseManifestFile(file) {
  const text = readFileSync(file, 'utf8');
  const match = text.match(/__RSC_MANIFEST\[[\s\S]+?\]\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
  if (!match) throw new Error(`Could not parse client reference manifest: ${file}`);
  return JSON.parse(match[1]);
}

function toPosix(p) {
  return p.split(sep).join('/');
}

/**
 * @returns {{ routes: Record<string, { rawBytes: number; gzipBytes: number; chunks: string[] }>, skippedHandlers: number }}
 */
export function collectRouteSizes(nextDir) {
  const appDir = join(nextDir, 'server', 'app');
  const routesManifestPath = join(nextDir, 'app-path-routes-manifest.json');
  if (!existsSync(appDir)) throw new Error(`Next app output not found: ${appDir}`);
  if (!existsSync(routesManifestPath)) {
    throw new Error(`Next route manifest not found: ${routesManifestPath}`);
  }
  const appRoutes = JSON.parse(readFileSync(routesManifestPath, 'utf8'));
  const chunkCache = new Map();
  const routes = {};
  let skippedHandlers = 0;

  for (const manifestFile of walk(appDir)) {
    const rel = toPosix(relative(appDir, manifestFile)).replace(
      /_client-reference-manifest\.js$/,
      '',
    );
    if (rel.endsWith('/route') || rel === 'route') {
      skippedHandlers += 1;
      continue;
    }
    const route = appRoutes[`/${rel}`];
    if (!route || route.startsWith('/api/')) {
      skippedHandlers += 1;
      continue;
    }

    const manifest = parseManifestFile(manifestFile);
    const fileSet = new Set();
    for (const files of Object.values(manifest.entryJSFiles ?? {})) {
      for (const file of files) fileSet.add(file);
    }
    const chunks = [...fileSet].sort();
    let rawBytes = 0;
    let gzipBytes = 0;
    for (const chunk of chunks) {
      let size = chunkCache.get(chunk);
      if (!size) {
        const chunkPath = join(nextDir, chunk);
        if (!existsSync(chunkPath)) {
          throw new Error(`Chunk listed in ${manifestFile} is missing: ${chunkPath}`);
        }
        const contents = readFileSync(chunkPath);
        size = { raw: statSync(chunkPath).size, gzip: gzipSync(contents).length };
        chunkCache.set(chunk, size);
      }
      rawBytes += size.raw;
      gzipBytes += size.gzip;
    }
    routes[route] = { rawBytes, gzipBytes, chunks };
  }

  return { routes, skippedHandlers };
}

export function budgetForRoute(route, budgets) {
  if (Object.prototype.hasOwnProperty.call(budgets.routes ?? {}, route)) {
    return budgets.routes[route];
  }
  return budgets.defaultMaxKb;
}

/**
 * @returns {{ ok: boolean; rows: Array<{route:string; rawKb:number; gzipKb:number; maxKb:number; over:boolean}>; failures: string[]; missing: string[] }}
 */
export function evaluateBudgets(routes, budgets) {
  const rows = [];
  const failures = [];
  for (const [route, size] of Object.entries(routes)) {
    const maxKb = budgetForRoute(route, budgets);
    const rawKb = size.rawBytes / 1024;
    const over = rawKb > maxKb;
    rows.push({
      route,
      rawKb,
      gzipKb: size.gzipBytes / 1024,
      maxKb,
      over,
    });
    if (over) {
      failures.push(
        `${route}: first-load JS ${rawKb.toFixed(1)} KB exceeds budget ${maxKb} KB (+${(rawKb - maxKb).toFixed(1)} KB)`,
      );
    }
  }
  rows.sort((a, b) => b.rawKb - a.rawKb);

  const missing = (budgets.requiredRoutes ?? []).filter((route) => !(route in routes));
  for (const route of missing) failures.push(`${route}: required route missing from the build output`);

  return { ok: failures.length === 0, rows, failures, missing };
}

export function formatReport(result) {
  const lines = [
    'Route'.padEnd(48) + 'Raw KB'.padStart(9) + 'Gzip KB'.padStart(10) + 'Budget KB'.padStart(11) + '  Status',
    '-'.repeat(78),
  ];
  for (const row of result.rows) {
    lines.push(
      row.route.padEnd(48) +
        row.rawKb.toFixed(1).padStart(9) +
        row.gzipKb.toFixed(1).padStart(10) +
        String(row.maxKb).padStart(11) +
        '  ' +
        (row.over ? 'OVER' : 'ok'),
    );
  }
  lines.push('-'.repeat(78));
  if (result.ok) {
    lines.push(`Bundle budget: PASS (${result.rows.length} routes within budget)`);
  } else {
    lines.push(`Bundle budget: FAIL (${result.failures.length} problem${result.failures.length === 1 ? '' : 's'})`);
    for (const failure of result.failures) lines.push(`  - ${failure}`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  let nextDir = join(webRoot, '.next');
  let budgetsFile = join(webRoot, 'perf-budgets.json');
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--next-dir') nextDir = resolve(argv[++i] ?? '');
    else if (argv[i] === '--budgets') budgetsFile = resolve(argv[++i] ?? '');
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return { nextDir, budgetsFile };
}

function main() {
  try {
    const { nextDir, budgetsFile } = parseArgs(process.argv.slice(2));
    if (!existsSync(budgetsFile)) throw new Error(`Budgets file not found: ${budgetsFile}`);
    const budgets = JSON.parse(readFileSync(budgetsFile, 'utf8'));
    const { routes } = collectRouteSizes(nextDir);
    const result = evaluateBudgets(routes, budgets);
    console.log(formatReport(result));
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    console.error(`verify-bundle-budget: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
