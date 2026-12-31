// "Paid by someone else": who logged an expense vs. who actually paid it. Pure + DOM-free.
//
// A group expense has a PAYER (payer_id — whose money it was; every pending share is a debt
// to them) and a LOGGER (created_by — who typed it in). They're the same person unless the
// expense was added on someone else's behalf. Balances only ever look at the payer, so the
// netting / settle / simplify maths is unchanged; the logger only matters for permissions
// and the "Added by …" note. Older rows have no created_by — treat the payer as the logger.

/** Who logged the expense (falls back to the payer for rows from before created_by). */
export const loggedBy = (exp) => (exp && (exp.created_by || exp.payer_id)) || null;

/** True when the expense was added by someone other than the person who paid it. */
export const addedOnBehalf = (exp) => !!exp && !!exp.created_by && exp.created_by !== exp.payer_id;

/**
 * May `uid` edit / delete this expense? The payer (it's their money) and whoever logged it
 * (to fix their own typo). Settled-share locks are applied separately by the caller.
 */
export function canManageExpense(exp, uid) {
  if (!exp || !uid) return false;
  return exp.payer_id === uid || loggedBy(exp) === uid;
}

/**
 * The expense_splits rows to insert for a new / re-split expense. The PAYER's own share is
 * already paid (their money) so it's 'done'; everyone else's is 'pending' — a debt to the
 * payer. Note it's the payer, not the person logging it, whose share starts settled.
 * `shares` is [{ userId, share }] (from computeSplits, summing exactly to the amount).
 */
export function initialSplitRows(expenseId, shares, payerId, nowIso = new Date().toISOString()) {
  return shares.map((s) => {
    const paid = s.userId === payerId;
    return {
      expense_id: expenseId,
      debtor_id: s.userId,
      share_amount: s.share,
      status: paid ? 'done' : 'pending',
      settled_at: paid ? nowIso : null,
    };
  });
}

/**
 * Resolve the chosen payer against the people in the split: keep the choice while they're
 * still in it, otherwise fall back to `me` (e.g. the chosen friend was removed).
 */
export function resolvePayer(chosenId, memberIds, me) {
  return chosenId && memberIds.includes(chosenId) ? chosenId : me;
}
