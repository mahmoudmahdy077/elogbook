import * as Sentry from '@sentry/nextjs';

const patterns: [RegExp, string][] = [
  // Postgres codes
  [/23505|duplicate key|unique constraint/i, 'This record already exists.'],
  [/42501|permission denied|violates row.level security/i, "You don't have permission to do this."],
  [/23503|foreign key/i, 'This record is linked to other data and cannot be changed.'],
  [/23514|violates check/i, 'The data entered violates a validation rule.'],
  [/22P02|invalid input syntax/i, 'Invalid data format entered.'],
  [/40001|serialization failure/i, 'A conflict occurred. Please try again.'],
  [/40P01|deadlock detected/i, 'A system conflict occurred. Please try again.'],
  // Supabase auth
  [/EmailNotConfirmed/i, 'Please confirm your email address before signing in.'],
  [/InvalidLoginCredentials|invalid_credentials/i, 'Invalid email or password.'],
  [/OtpExpired/i, 'The verification code has expired. Request a new one.'],
  [/SmtpError/i, 'Unable to send email. Please try again later.'],
  [/UserAlreadyRegistered/i, 'An account with this email already exists.'],
  [/RateLimitExceeded/i, 'Too many attempts. Please wait and try again.'],
  // Network
  [/Failed to fetch|NetworkError|Network request failed/i, 'A network error occurred. Check your connection.'],
  [/timeout/i, 'The request timed out. Please try again.'],
  [/abort/i, 'The request was cancelled.'],
];

// Short, human-authored validation sentences from the app itself are safe to
// show verbatim; only raw database/runtime failures should fall back to the
// generic support message.
const SAFE_VALIDATION_PATTERN =
  /(is required|are required|must be|must contain|must match|do not match|does not match|at least \d|at most \d|invalid (?:hours|code|json|file|data|value|url|number)|is not valid|valid https?:\/\/|not allowed|exceeds|no .* configured|unavailable|could not|unable to|please |check your|already exists|only .* can|between \d+ and \d+|password .* character)/i;
const TECHNICAL_MARKER_PATTERN =
  /(PGRST\d*|SQLSTATE|violates|duplicate key|constraint|relation "|column "|syntax error|TypeError|ReferenceError|stack| at https?:|ECONN|ENOTFOUND|JWT|secret key|password hash)/i;

export function toUserMessage(raw: string): string {
  Sentry.captureMessage(raw, 'info');

  for (const [regex, message] of patterns) {
    if (regex.test(raw)) return message;
  }

  if (
    raw.length > 0 &&
    raw.length <= 220 &&
    !/[\r\n]/.test(raw) &&
    SAFE_VALIDATION_PATTERN.test(raw) &&
    !TECHNICAL_MARKER_PATTERN.test(raw)
  ) {
    return raw;
  }

  return 'Something went wrong. Please try again. If the problem persists, contact support.';
}
