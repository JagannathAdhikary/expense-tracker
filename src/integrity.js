// Group-money integrity rules shared by the app (and mirrored server-side in
// migration_integrity.sql). Pure / DOM-free.

const isPayment = (t) => t && (t.kind === 'transfer' || t.kind === 'transfer_closed');
const ts = (v) => (v ? Date.parse(v) : NaN);

/**
 * An expense is LOCKED (no amount / split / payer change, no delete) once money has
 * moved against it:
 *  - any non-payer share is settled ('done'), or
 *  - in a simplified group, any payment was recorded in the group after the expense
 *    was created (payments there are re-routed group-wide, so they cover it) — as
 *    long as someone besides the payer has a share in it.
 * Description, category, payment method and date stay editable.
 */
export function expenseLocked(exp, splits, settlements = []) {
  if (!exp) return false;
  const others = (splits || []).filter((s) => s.expense_id === exp.id && s.debtor_id !== exp.payer_id);
  if (others.some((s) => s.status === 'done')) return true;
  // An expense nobody else shares in isn't in anyone's balance — nothing to protect
  // (also keeps a just-created expense free to receive its shares).
  if (!others.length) return false;
  const created = ts(exp.created_at);
  return (settlements || []).some((t) => isPayment(t) && t.group_id === exp.group_id && (Number.isNaN(created) || ts(t.created_at) > created));
}

export const LOCKED_DELETE_MSG = 'Payments have been made against this expense, so it can no longer be deleted.';

/**
 * A member may leave a group only when nothing involving them is still open:
 * no unsettled share they owe, none owed to them on an expense they paid, and no
 * counted simplified payment to or from them (those settle only when the books close).
 * Otherwise their debts would silently vanish from everyone else's balances.
 */
export function leaveBlocked(uid, expenses, splits, settlements = []) {
  const payerOf = new Map((expenses || []).map((e) => [e.id, e.payer_id]));
  for (const s of splits || []) {
    if (s.status !== 'pending' || !payerOf.has(s.expense_id) || !(Number(s.share_amount) > 0)) continue;
    const payer = payerOf.get(s.expense_id);
    if (s.debtor_id === payer) continue;
    if (s.debtor_id === uid || payer === uid) return true;
  }
  return (settlements || []).some((t) => t && t.kind === 'transfer' && (t.from_user === uid || t.to_user === uid));
}

export const LEAVE_BLOCKED_MSG = 'Settle up first — you still have unsettled shares in this group. Leaving now would make them disappear from everyone’s balances.';
