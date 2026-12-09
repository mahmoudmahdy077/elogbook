/**
 * CORE loop 2 — the resident's correction path, shared by the web form and
 * the Expo edit form: a rejected case is saved back to draft, then submitted.
 *
 * The mobile form used to send no status on edit (H6). That works for a draft
 * row, but a rejected row keeps its old status and the case_entries UPDATE
 * policy's WITH CHECK only admits draft/pending, so the edit failed at the
 * database. Returning 'draft' here makes the mobile path match the web form
 * and the case status guard (rejected -> draft -> pending).
 */
export function correctionStatusForEdit(
  sourceStatus: string | null | undefined,
): 'draft' | undefined {
  return sourceStatus === 'rejected' ? 'draft' : undefined;
}
