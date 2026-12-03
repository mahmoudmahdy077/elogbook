#!/usr/bin/env node
/**
 * Gate J — tracked Supabase auth settings must stay hardened (D9).
 * The hosted dashboard is separate; this catches regressions in the repo.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const config = readFileSync(join(ROOT, 'supabase', 'config.toml'), 'utf8');

function check(name, ok) {
  if (!ok) {
    console.error(`Gate J FAILED: ${name}`);
    process.exitCode = 1;
  } else {
    console.log(`Gate J: ${name} — ok`);
  }
}

const auth = config.match(/\[auth\]([\s\S]*?)(?:\n\[|$)/);
check('[auth] section exists', Boolean(auth));
const body = auth?.[1] ?? '';
check('JWT expiry is at most 1 hour', /jwt_expiry\s*=\s*(\d+)/.test(body) && Number(body.match(/jwt_expiry\s*=\s*(\d+)/)?.[1]) <= 3600);
check('refresh token rotation is enabled', /enable_refresh_token_rotation\s*=\s*true/.test(body));
check('refresh reuse interval is bounded', /refresh_token_reuse_interval\s*=\s*(\d+)/.test(body) && Number(body.match(/refresh_token_reuse_interval\s*=\s*(\d+)/)?.[1]) <= 30);
check('minimum password length is at least 12', /minimum_password_length\s*=\s*(\d+)/.test(body) && Number(body.match(/minimum_password_length\s*=\s*(\d+)/)?.[1]) >= 12);

if (process.exitCode) process.exit(process.exitCode);
console.log('Gate J passed: tracked auth config is hardened');
