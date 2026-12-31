import { describe, it, expect } from 'vitest';
import { hasTransferPayments, simplifyOffBlocked, isSimplifyLockedError } from '../src/simplifyGuard.js';
import { groupNetsPaise, netBetweenPaise } from '../src/split.js';

const setts = [
  { group_id: 'g1', kind: 'manual', from_user: 'a', to_user: 'b', amount: 10 },
  { group_id: 'g2', kind: 'transfer', from_user: 'a', to_user: 'b', amount: 8 },
  { group_id: 'g3', kind: 'simplified', from_user: 'a', to_user: 'b', amount: 5 },
];

describe('hasTransferPayments', () => {
  it('is true only for a group with a transfer row', () => {
    expect(hasTransferPayments(setts, 'g2')).toBe(true);
    expect(hasTransferPayments(setts, 'g1')).toBe(false); // manual = history only
    expect(hasTransferPayments(setts, 'g3')).toBe(false); // legacy simplified = history only
    expect(hasTransferPayments(setts, 'nope')).toBe(false);
  });
  it('tolerates missing input', () => {
    expect(hasTransferPayments(null, 'g2')).toBe(false);
    expect(hasTransferPayments([null], 'g2')).toBe(false);
  });
});

describe('simplifyOffBlocked', () => {
  it('blocks turning off a simplified group that has transfers', () => {
    expect(simplifyOffBlocked({ id: 'g2', simplifyDebts: true }, setts)).toBe(true);
  });
  it('never blocks turning Simplify on', () => {
    expect(simplifyOffBlocked({ id: 'g2', simplifyDebts: false }, setts)).toBe(false);
  });
  it('does not block groups without transfers', () => {
    expect(simplifyOffBlocked({ id: 'g1', simplifyDebts: true }, setts)).toBe(false);
    expect(simplifyOffBlocked(null, setts)).toBe(false);
  });
});

describe('isSimplifyLockedError', () => {
  it('recognises the trigger refusal only', () => {
    expect(isSimplifyLockedError({ message: 'simplify_locked: group has simplified payments' })).toBe(true);
    expect(isSimplifyLockedError({ message: 'permission denied' })).toBe(false);
    expect(isSimplifyLockedError(null)).toBe(false);
  });
});

// Why the lock exists: a transfer is counted by the simplified view but not by the
// pair-by-pair view, so the two disagree whenever a transfer exists.
describe('the gap the lock protects against', () => {
  it('pair-by-pair view ignores a transfer the simplified view counts', () => {
    const exps = [{ id: 'e1', payer_id: 'b' }];
    const splits = [
      { expense_id: 'e1', debtor_id: 'b', share_amount: 23, status: 'done' },
      { expense_id: 'e1', debtor_id: 'a', share_amount: 23, status: 'pending' },
    ];
    const t = [{ group_id: 'g', kind: 'transfer', from_user: 'a', to_user: 'b', amount: 8 }];
    expect(groupNetsPaise(exps, splits, ['a', 'b'], t).get('a')).toBe(1500); // owes 15 — correct
    expect(netBetweenPaise(exps, splits, 'a', 'b')).toBe(2300); // shows 23 — off by the 8 paid
    expect(simplifyOffBlocked({ id: 'g', simplifyDebts: true }, t)).toBe(true);
  });
});
