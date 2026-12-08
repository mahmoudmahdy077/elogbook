#!/usr/bin/env node
/**
 * Prod-dependency security audit gate with an explicit, documented allowlist.
 *
 * Why not `pnpm.auditConfig.ignoreGhsa`: pnpm 9.15 (our pinned version) ignores
 * that setting — GHSA-based audit filtering only landed in pnpm 10.11
 * (`auditConfig.ignoreGhsas`). This script gives the same guarantee today:
 * the command FAILS if any HIGH/CRITICAL advisory is present whose GHSA id is
 * not in ALLOWED_GHSAS below, and passes when the only remaining findings are
 * the explicitly accepted ones.
 *
 * Current allowlist (see also pnpm-workspace.yaml comment): three advisories
 * whose only patched versions are MAJOR bumps of Expo build tooling (not
 * shipped runtime code):
 *  - image-size  GHSA-5p2g-fcmc-qvqq, GHSA-w3rx-r6r6-pgpr (metro/@expo/cli dep;
 *    forcing image-size@2.x risks breaking Expo/EAS builds)
 *  - zod         GHSA-mrhx-c7xc-m3w5 (the affected copy, 3.25.76, is
 *    @expo/cli's config validator; no zod 3.x patch exists, forcing 4.x breaks
 *    expo config validation)
 * Revisit when Expo 56 point releases bump metro/@expo/cli past these.
 */
import { execFileSync } from 'node:child_process';

const ALLOWED_GHSAS = new Set([
  'GHSA-5p2g-fcmc-qvqq', // image-size
  'GHSA-w3rx-r6r6-pgpr', // image-size
  'GHSA-mrhx-c7xc-m3w5', // zod
]);

let raw;
try {
  raw = execFileSync('pnpm', ['audit', '--prod', '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 256 * 1024 * 1024,
  });
} catch (err) {
  // pnpm audit exits non-zero when advisories exist — its stdout still carries
  // the JSON report, which is what we parse below.
  raw = (err && typeof err.stdout === 'string') ? err.stdout : '';
  if (!raw.trim()) {
    console.error('security-audit: could not read pnpm audit JSON output');
    process.exit(2);
  }
}

const report = JSON.parse(raw);
const advisories = Object.values(report.advisories ?? {}).flat();

const blocking = [];
const allowed = [];
const seen = new Set();
for (const a of advisories) {
  const id = a.github_advisory_id ?? a.id ?? `module:${a.module_name}`;
  if (seen.has(id)) continue;
  seen.add(id);
  if (ALLOWED_GHSAS.has(id)) {
    allowed.push(id);
  } else if (['high', 'critical'].includes(a.severity)) {
    blocking.push(`${a.severity.toUpperCase()} ${a.module_name} ${id} (patched: ${a.patched_versions})`);
  }
}

if (allowed.length) {
  console.log(`security-audit: ${allowed.length} accepted advisory/advisories (documented allowlist): ${allowed.join(', ')}`);
}
if (blocking.length) {
  console.error('security-audit: FAIL — HIGH/CRITICAL advisories not on the allowlist:');
  for (const line of blocking) console.error(`  - ${line}`);
  process.exit(1);
}
console.log('security-audit: PASS — no un-allowed high/critical advisories in prod deps');
