/**
 * S1 loop 1 — the resident's correction path, shared by the web form and
 * the Expo edit form: a rejected case is saved back to draft, then submitted.
 *
 * The mobile form sends no status on an ordinary draft edit (H6: the submit
 * RPC owns the transition). A rejected row, however, cannot be field-edited
 * in place: the write-once trigger only admits rejected -> draft. Returning
 * 'draft' here makes the mobile edit path match the web form, RLS and the
 * case status guard (rejected -> draft -> pending).
 */
export function correctionStatusForEdit(
  sourceStatus: string | null | undefined,
): 'draft' | undefined {
  return sourceStatus === 'rejected' ? 'draft' : undefined;
}
