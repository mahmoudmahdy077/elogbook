#!/usr/bin/env node
/**
 * SKILLS25 loop 19 — CI/supply-chain hardening gate.
 *
 * Fails when a workflow regresses on the controls this loop established:
 *  - every remote action is pinned to a full 40-hex commit SHA (tags are mutable);
 *  - no workflow installs dependencies with --no-frozen-lockfile;
 *  - no event/input expression is interpolated inside a run: script;
 *  - scanner images and the Docker base image are pinned by digest;
 *  - the workflows that do not need a write token declare read-only permissions.
 *
 * pull_request_target is not used today and is refused here so it cannot be
 * added silently.
 *
 * Usage: node scripts/verify-ci-hardening.mjs [repo-root]
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const root = resolve(process.argv[2] ?? process.cwd());
const wfDir = join(root, '.github', 'workflows');
const failures = [];

if (!existsSync(wfDir)) {
  console.error('verify-ci-hardening: no .github/workflows directory');
  process.exit(1);
}

const permissionRequired = new Set([
  'ci.yml',
  'gates.yml',
  'security.yml',
  'backup.yml',
  'deploy-mobile.yml',
  'deploy-preview.yml',
  'codeql.yml',
  'container-scan.yml',
  'dast.yml',
  'sbom.yml',
  'semgrep.yml',
]);
// cd.yml is intentionally exempt: its Vercel step consumes GITHUB_TOKEN for
// deployment statuses and its required scopes are an owner decision (loop 19).

const files = readdirSync(wfDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
let runBlocks = 0;

for (const file of files) {
  const text = readFileSync(join(wfDir, file), 'utf8');
  const lines = text.split('\n');

  if (/pull_request_target\s*:/.test(text)) {
    failures.push(`${file}: pull_request_target is not permitted`);
  }

  lines.forEach((line, i) => {
    const uses = line.match(/^\s*-?\s*uses:\s*([^\s#]+)/);
    if (uses) {
      const spec = uses[1];
      if (!spec.startsWith('./')) {
        const at = spec.lastIndexOf('@');
        const ref = at === -1 ? '' : spec.slice(at + 1);
        if (!/^[0-9a-f]{40}$/i.test(ref)) {
          failures.push(`${file}:${i + 1}: action not pinned to a 40-hex SHA: ${spec}`);
        }
      }
    }

    if (line.includes('--no-frozen-lockfile')) {
      failures.push(`${file}:${i + 1}: dependency install without a frozen lockfile`);
    }
  });

  // Walk run: blocks (inline or literal) and refuse event/input interpolation.
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^(\s*)run:\s*(.*)$/);
    if (!m) continue;
    const baseIndent = m[1].length;
    let body = [m[2]];
    if (m[2] === '|' || m[2] === '>' || m[2] === '|-' || m[2] === '>-') {
      body = [];
      let j = i + 1;
      for (; j < lines.length; j += 1) {
        const ln = lines[j];
        if (ln.trim() === '') continue;
        const indent = ln.length - ln.trimStart().length;
        if (indent <= baseIndent) break;
        body.push(ln);
      }
      i = j - 1;
    }
    runBlocks += 1;
    const script = body.join('\n');
    if (/\$\{\{[^}]*\b(github\.event|inputs)\./.test(script)) {
      failures.push(`${file}: run script interpolates event/input data; pass it through env instead`);
    }
  }

  if (permissionRequired.has(file)) {
    if (!/^permissions:/m.test(text)) {
      failures.push(`${file}: missing top-level permissions block`);
    }
  }
}

const semgrep = readFileSync(join(wfDir, 'semgrep.yml'), 'utf8');
if (!/image:\s*returntocorp\/semgrep:[^\s]+@sha256:[0-9a-f]{64}/.test(semgrep)) {
  failures.push('semgrep.yml: scanner image is not pinned by digest');
}

const dast = readFileSync(join(wfDir, 'dast.yml'), 'utf8');
if (!/ghcr\.io\/zaproxy\/zaproxy:[^\s]+@sha256:[0-9a-f]{64}/.test(dast)) {
  failures.push('dast.yml: ZAP image is not pinned by digest');
}

const dockerfile = join(root, 'apps/web/Dockerfile');
if (existsSync(dockerfile)) {
  const df = readFileSync(dockerfile, 'utf8');
  const stages = new Set();
  for (const line of df.split('\n')) {
    if (!/^FROM\s+/i.test(line)) continue;
    const parts = line.trim().split(/\s+/);
    const source = parts[1];
    const aliasIndex = parts.findIndex((p) => p.toUpperCase() === 'AS');
    const alias = aliasIndex > 0 ? parts[aliasIndex + 1] : null;
    if (!stages.has(source) && !/@sha256:[0-9a-f]{64}/.test(source)) {
      failures.push(`apps/web/Dockerfile: base image not pinned by digest: ${line.trim()}`);
    }
    if (alias) stages.add(alias);
  }
}

if (runBlocks === 0) failures.push('no run: blocks found; the workflow scan is broken');

if (failures.length > 0) {
  console.error(`verify-ci-hardening: ${failures.length} failure(s)`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}

console.log(`verify-ci-hardening: OK (${files.length} workflows, ${runBlocks} run blocks)`);
