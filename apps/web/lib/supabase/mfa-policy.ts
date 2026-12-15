/**
 * MFA bypass policy — one place that decides whether `DISABLE_MFA=true` may
 * actually disarm privileged MFA.
 *
 * The flag exists for local development against an auth server without GoTrue
 * MFA endpoints. Production must never honour it, and that must hold at the
 * point of use as well as at boot: a process that somehow starts without the
 * boot contract running (an alternate entry point, a swallowed exit) must
 * still fail closed. packages/env refuses the flag at boot; this is the
 * request-time half of the same rule.
 */
export function isMfaBypassAllowed(
  source: Record<string, string | undefined> = process.env,
): boolean {
  return source.DISABLE_MFA === 'true' && source.NODE_ENV !== 'production';
}
