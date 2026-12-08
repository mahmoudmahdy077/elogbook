#!/usr/bin/env node
/**
 * SKILLS25 loop 21 — Supabase anon privilege gate.
 *
 * The deployed grant matrix (20261028) gave anon ALL on every public table and
 * default privileges on future objects, leaving RLS as the only gate. This
 * script replays the grants/revokes in migration order and fails when:
 *  - anon still holds blanket table privileges at the end of the set;
 *  - anon can read anything other than the public plan catalogue;
 *  - anon keeps default privileges on future tables or sequences;
 *  - the custom_plan_features SELECT policy is not restricted to authenticated;
 *  - the legacy definer helpers invite_user / tenant_identifiable_allowed stay
 *    PUBLIC-executable.
 *
 * Usage: node scripts/verify-supabase-grants.mjs [repo-root]
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const root = resolve(process.argv[2] ?? process.cwd());
const dir = join(root, 'supabase', 'migrations');
if (!existsSync(dir)) {
  console.error('verify-supabase-grants: no supabase/migrations directory');
  process.exit(1);
}

const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
let anonAllTables = false;
const anonTables = new Set();
let anonDefaults = false;
const policies = new Map();
let inviteRevoked = false;
let helperRevoked = false;

for (const file of files) {
  const text = readFileSync(join(dir, file), 'utf8');

  if (/GRANT\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+TO[^;]*\banon\b/i.test(text)) {
    anonAllTables = true;
    anonTables.clear();
  }
  if (/REVOKE\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM[^;]*\banon\b/i.test(text)) {
    anonAllTables = false;
    anonTables.clear();
  }

  for (const m of text.matchAll(/GRANT\s+([A-Z ,]+)\s+ON\s+(?:TABLE\s+)?public\."?([a-z0-9_]+)"?\s+TO[^;]*\banon\b/gi)) {
    anonTables.add(m[2].toLowerCase());
  }
  for (const m of text.matchAll(/REVOKE\s+[A-Z ,]+\s+ON\s+(?:TABLE\s+)?public\."?([a-z0-9_]+)"?\s+FROM[^;]*\banon\b/gi)) {
    anonTables.delete(m[1].toLowerCase());
  }

  if (/ALTER\s+DEFAULT\s+PRIVILEGES[^;]*GRANT[^;]*TO[^;]*\banon\b/is.test(text)) anonDefaults = true;
  if (/ALTER\s+DEFAULT\s+PRIVILEGES[^;]*REVOKE[^;]*FROM[^;]*\banon\b/is.test(text)) anonDefaults = false;

  for (const m of text.matchAll(/DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?"?([^"\n]+)"?\s+ON\s+(?:public\.)?"?([a-z0-9_]+)"?/gi)) {
    policies.delete(`${m[2].toLowerCase()}::${m[1].trim().toLowerCase()}`);
  }
  for (const m of text.matchAll(/CREATE\s+POLICY\s+"?([^"\n]+)"?\s+ON\s+(?:public\.)?"?([a-z0-9_]+)"?([\s\S]*?);/gi)) {
    policies.set(`${m[2].toLowerCase()}::${m[1].trim().toLowerCase()}`, m[0]);
  }
  if (/REVOKE[^;]*FUNCTION[^;]*\binvite_user\b[^;]*FROM[^;]*\b(PUBLIC|anon)\b/i.test(text)) inviteRevoked = true;
  if (/REVOKE[^;]*FUNCTION[^;]*\btenant_identifiable_allowed\b[^;]*FROM[^;]*\b(PUBLIC|anon)\b/i.test(text)) helperRevoked = true;
}

const failures = [];
if (anonAllTables) failures.push('anon still holds ALL on all public tables');
const allowed = new Set();
for (const t of anonTables) {
  if (!allowed.has(t)) failures.push(`anon can read table ${t}`);
}
if (anonDefaults) failures.push('anon still has default privileges on future tables/sequences');
for (const [key, block] of policies) {
  if (!key.startsWith('custom_plan_features::')) continue;
  if (!/\bTO\s+authenticated\b/i.test(block)) {
    failures.push(`custom_plan_features policy "${key.split('::')[1]}" is not restricted to authenticated`);
  }
}
if (!inviteRevoked) failures.push('invite_user is not revoked from PUBLIC/anon');
if (!helperRevoked) failures.push('tenant_identifiable_allowed is not revoked from PUBLIC/anon');

if (failures.length > 0) {
  console.error(`verify-supabase-grants: ${failures.length} failure(s)`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}

console.log(`verify-supabase-grants: OK (${files.length} migrations; anon reads: ${[...anonTables].join(', ') || 'none'})`);
