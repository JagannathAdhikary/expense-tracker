// Settle rules for groups with "Simplify debts" on. Pure / DOM-free.
//
// In a simplified group a payment is recorded as ONE 'transfer' settlement (re-routed
// to whoever the simplified view says), and no expense share is flipped — so shares
// stay 'pending' even after their debt is paid. Two consequences handled here:
//
//  1. Per-expense settling is meaningless there (and would double-pay a debt that a
//     transfer already covered) — settling happens only from the "You owe" card.
//  2. A share's *displayed* status must follow the debtor's real balance: once a member
//     owes nothing overall in the group (simplified net <= 0), every share they owe is
//     covered. A share's stored status still wins when it's 'done'.
//
// When every balance in the group is exactly 0 and transfers exist, the books can be
// closed: all pending shares -> done, transfers -> history ('transfer_closed'). That is
// done server-side by close_group_books (migration_close_books.sql), which re-checks.

import { groupNetsPaise } from './split.js';

/** Members whose simplified net is <= 0 (owe nothing overall). Set<userId>. */
export function coveredDebtors(expenses, splits, memberIds, settlements = []) {
  const nets = groupNetsPaise(expenses, splits, memberIds, settlements);
  const out = new Set();
  for (const [uid, paise] of nets) if (paise <= 0) out.add(uid);
  return out;
}

/**
 * Settle context for one group: { simplified, covered }.
 * `covered` is only computed (non-empty) for simplified groups.
 */
export function settleContext(group, expenses, splits, settlements = []) {
  const simplified = !!group?.simplifyDebts;
  if (!simplified) return { simplified: false, covered: new Set() };
  const memberIds = (group.members || []).map((m) => m.id);
  return { simplified: true, covered: coveredDebtors(expenses, splits, memberIds, settlements) };
}

/**
 * Whether a share counts as settled for display / totals.
 * The payer's own share is always settled. Otherwise: stored 'done', or — in a
 * simplified group — the debtor owes nothing overall.
 */
export function shareSettled(split, payerId, ctx) {
  if (!split) return false;
  if (split.status === 'done') return true;
  if (split.debtor_id === payerId) return true;
  return !!ctx?.simplified && ctx.covered.has(split.debtor_id);
}

/** Per-expense settling (row button / tick / swipe) is allowed only outside simplified groups. */
export const perShareSettleAllowed = (group) => !!group && !group.simplifyDebts && !group.retired;

/**
 * True when the group's books can be closed: it has at least one counted transfer,
 * every member's simplified net is exactly 0 paise, and no pending share involves
 * anyone outside the member list (their balance isn't in the nets). The server
 * function re-verifies all of this before changing anything.
 */
export function booksClosable(expenses, splits, memberIds, settlements = []) {
  if (!(settlements || []).some((t) => t && t.kind === 'transfer')) return false;
  const members = new Set(memberIds);
  const payerOf = new Map(expenses.map((e) => [e.id, e.payer_id]));
  for (const s of splits) {
    if (s.status !== 'pending' || !payerOf.has(s.expense_id)) continue;
    const payer = payerOf.get(s.expense_id);
    if (s.debtor_id === payer) continue;
    if (!members.has(s.debtor_id) || !members.has(payer)) return false;
  }
  for (const t of settlements) if (t && t.kind === 'transfer' && (!members.has(t.from_user) || !members.has(t.to_user))) return false;
  const nets = groupNetsPaise(expenses, splits, memberIds, settlements);
  for (const v of nets.values()) if (v !== 0) return false;
  return true;
}
