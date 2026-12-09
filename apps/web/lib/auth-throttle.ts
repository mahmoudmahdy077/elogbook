/**
 * Per-account credential throttles (E2 loop 6).
 *
 * The existing limiter keys on the client IP. That stops one host hammering
 * the login form but not a distributed attempt at one mailbox, so every
 * password login and reset request also consumes an account bucket keyed on a
 * SHA-256 of the normalized address. The address itself is never stored in
 * Redis; a hash is enough to count and is not reversible at this scale.
 *
 * Login buckets count attempts and are cleared on success, so the threshold
 * is effectively "failed attempts". Unknown addresses consume the same
 * buckets, which keeps the lockout from becoming an existence oracle.
 */
import { createHash } from 'node:crypto';
import { checkRateLimit, resetRateLimit } from './rate-limit-redis';

export const LOGIN_ACCOUNT_MAX_FAILURES = 5;
export const LOGIN_ACCOUNT_WINDOW_SECONDS = 15 * 60;

export const RESET_ACCOUNT_MAX_REQUESTS = 3;
export const RESET_ACCOUNT_WINDOW_SECONDS = 15 * 60;

/** IP budgets are intentionally looser than the account budget. */
export const LOGIN_IP_MAX_REQUESTS = 30;
export const RESET_IP_MAX_REQUESTS = 10;

export function normalizeAccount(email: string): string {
  return email.trim().toLowerCase();
}

export function accountThrottleKey(email: string): string {
  return createHash('sha256').update(normalizeAccount(email)).digest('hex');
}

export function loginAccountKey(email: string): string {
  return `login-account:${accountThrottleKey(email)}`;
}

export function resetAccountKey(email: string): string {
  return `reset-account:${accountThrottleKey(email)}`;
}

/** Consume one login attempt for the account. Denied means locked out. */
export function checkLoginAccount(email: string) {
  return checkRateLimit(
    loginAccountKey(email),
    LOGIN_ACCOUNT_MAX_FAILURES,
    LOGIN_ACCOUNT_WINDOW_SECONDS,
  );
}

/** A successful sign-in clears the failures for that account. */
export async function clearLoginFailures(email: string): Promise<void> {
  await resetRateLimit(loginAccountKey(email));
}

export function checkLoginIp(ip: string) {
  return checkRateLimit(`login:${ip}`, LOGIN_IP_MAX_REQUESTS);
}

export function checkResetAccount(email: string) {
  return checkRateLimit(
    resetAccountKey(email),
    RESET_ACCOUNT_MAX_REQUESTS,
    RESET_ACCOUNT_WINDOW_SECONDS,
  );
}

export function checkResetIp(ip: string) {
  return checkRateLimit(`reset:${ip}`, RESET_IP_MAX_REQUESTS);
}
