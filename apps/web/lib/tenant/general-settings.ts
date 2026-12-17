/**
 * Tenant admin general settings (institution profile) validation.
 * Kept free of server imports so the panel and API share the same rules.
 */
export const INSTITUTION_NAME_MIN = 2;
export const INSTITUTION_NAME_MAX = 120;

export type NameValidation =
  | { ok: true; value: string }
  | { ok: false; error: string };

export function normalizeInstitutionName(input: unknown): NameValidation {
  if (typeof input !== 'string') {
    return { ok: false, error: 'Institution name is required.' };
  }
  // Control characters (including newlines and tabs) have no place in a
  // single-line display name and can break logs/PDFs.
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code < 32 || code === 127) {
      return { ok: false, error: 'Institution name contains invalid characters.' };
    }
  }
  // Collapse runs of spaces and trim so accidental double spaces or trailing
  // spaces do not become part of the stored display name.
  const value = input.replace(/ {2,}/g, ' ').trim();
  if (value.length < INSTITUTION_NAME_MIN) {
    return { ok: false, error: 'Institution name must be at least 2 characters.' };
  }
  if (value.length > INSTITUTION_NAME_MAX) {
    return { ok: false, error: `Institution name must be ${INSTITUTION_NAME_MAX} characters or fewer.` };
  }
  return { ok: true, value };
}
