// "Simplify debts" lock. A payment settled from the simplified view is stored as a
// settlements row of kind 'transfer' (no shares flipped). Only the simplified view
// counts those rows (groupNetsPaise); the pair-by-pair view (Simplify off) reads
// pending shares alone and would silently drop them — over-stating what the payers
// owe. So once a group has any transfer, Simplify must stay on. Pure / DOM-free.
// Mirrored server-side by the guard_simplify_off trigger (migration_simplify_guard.sql).

export const SIMPLIFY_LOCKED_MSG =
  'Simplify can’t be turned off in this group: some payments were settled through simplified debts, and the regular view can’t count them.';

/** True if the group has any payment recorded from the simplified view. */
export function hasTransferPayments(settlements, groupId) {
  return (settlements || []).some((t) => t && t.group_id === groupId && t.kind === 'transfer');
}

/** True if turning Simplify OFF must be refused for this group right now. */
export function simplifyOffBlocked(group, settlements) {
  return !!group && !!group.simplifyDebts && hasTransferPayments(settlements, group.id);
}

/** True if a server error is the guard_simplify_off trigger's refusal. */
export const isSimplifyLockedError = (error) => /simplify_locked/i.test(String(error?.message || ''));
