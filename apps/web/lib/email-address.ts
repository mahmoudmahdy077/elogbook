/**
 * Email address validation that is safe on adversarial input.
 *
 * The common one-regex form (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`) is polynomial on
 * crafted strings; CodeQL flagged it as a high-severity ReDoS on the login and
 * reset routes. This splits the address first and applies a bounded pattern to
 * each part, so the work is linear in the input length.
 */
const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;
const MAX_DOMAIN_LENGTH = 253;
const MAX_LABEL_LENGTH = 63;

const LOCAL_RE = /^[^\s@]{1,64}$/;
const LABEL_RE = /^[^\s@]{1,63}$/;

export function normalizeEmailAddress(value: string): string {
  return value.trim().toLowerCase();
}

export function isEmailAddress(value: string): boolean {
  if (value.length === 0 || value.length > MAX_EMAIL_LENGTH) return false;

  const at = value.indexOf('@');
  if (at <= 0 || at !== value.lastIndexOf('@') || at === value.length - 1) return false;

  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (local.length > MAX_LOCAL_LENGTH || domain.length > MAX_DOMAIN_LENGTH) return false;
  if (!LOCAL_RE.test(local)) return false;

  const labels = domain.split('.');
  if (labels.length < 2) return false;
  return labels.every((label) => label.length <= MAX_LABEL_LENGTH && LABEL_RE.test(label));
}
