import { describe, it, expect } from 'vitest';
import { coveredDebtors, settleContext, shareSettled, perShareSettleAllowed, booksClosable } from '../src/simplifiedSettle.js';

// B paid a 300 dinner split equally between A, B, C.
const exps = [{ id: 'e1', payer_id: 'B' }];
const splits = [
  { id: 'sA', expense_id: 'e1', debtor_id: 'A', share_amount: 100, status: 'pending' },
  { id: 'sB', expense_id: 'e1', debtor_id: 'B', share_amount: 100, status: 'done' },
  { id: 'sC', expense_id: 'e1', debtor_id: 'C', share_amount: 100, status: 'pending' },
];
const members = ['A', 'B', 'C'];
const tr = (from, to, amount) => ({ group_id: 'g', kind: 'transfer', from_user: from, to_user: to, amount });
const group = (simplifyDebts, extra = {}) => ({ id: 'g', simplifyDebts, members: members.map((id) => ({ id })), ...extra });

describe('coveredDebtors', () => {
  it('nobody who owes is covered before any payment', () => {
    const c = coveredDebtors(exps, splits, members, []);
    expect(c.has('A')).toBe(false);
    expect(c.has('C')).toBe(false);
    expect(c.has('B')).toBe(true); // the creditor owes nothing
  });
  it('a member becomes covered exactly when their transfer clears their net', () => {
    expect(coveredDebtors(exps, splits, members, [tr('A', 'B', 99.99)]).has('A')).toBe(false); // 1 paisa short
    const c = coveredDebtors(exps, splits, members, [tr('A', 'B', 100)]);
    expect(c.has('A')).toBe(true);
    expect(c.has('C')).toBe(false);
  });
  it('a member owed more than they owe is covered without paying', () => {
    const e = [...exps, { id: 'e2', payer_id: 'A' }];
    const s = [...splits, { id: 'x', expense_id: 'e2', debtor_id: 'C', share_amount: 180, status: 'pending' }];
    expect(coveredDebtors(e, s, members, []).has('A')).toBe(true); // owes 100, owed 180
  });
});

describe('shareSettled', () => {
  const sA = splits[0];
  it('stored done always counts', () => {
    expect(shareSettled({ ...sA, status: 'done' }, 'B', { simplified: false, covered: new Set() })).toBe(true);
  });
  it("the payer's own share always counts", () => {
    expect(shareSettled({ ...splits[1], status: 'pending' }, 'B', { simplified: false, covered: new Set() })).toBe(true);
  });
  it('outside simplified groups a pending share stays pending', () => {
    expect(shareSettled(sA, 'B', { simplified: false, covered: new Set(['A']) })).toBe(false);
  });
  it('in a simplified group a pending share follows the debtor balance', () => {
    const ctx = settleContext(group(true), exps, splits, [tr('A', 'B', 100)]);
    expect(shareSettled(sA, 'B', ctx)).toBe(true);
    expect(shareSettled(splits[2], 'B', ctx)).toBe(false);
  });
  it('a later expense un-covers the debtor again (balance > 0)', () => {
    const e = [...exps, { id: 'e3', payer_id: 'C' }];
    const s = [...splits, { id: 'y', expense_id: 'e3', debtor_id: 'A', share_amount: 40, status: 'pending' }];
    const ctx = settleContext(group(true), e, s, [tr('A', 'B', 100)]);
    expect(shareSettled(splits[0], 'B', ctx)).toBe(false);
  });
  it('null split is not settled', () => {
    expect(shareSettled(null, 'B', { simplified: true, covered: new Set() })).toBe(false);
  });
});

describe('settleContext', () => {
  it('is empty for a non-simplified group', () => {
    const ctx = settleContext(group(false), exps, splits, [tr('A', 'B', 100)]);
    expect(ctx).toEqual({ simplified: false, covered: new Set() });
  });
});

describe('perShareSettleAllowed', () => {
  it('only in normal, active groups', () => {
    expect(perShareSettleAllowed(group(false))).toBe(true);
    expect(perShareSettleAllowed(group(true))).toBe(false);
    expect(perShareSettleAllowed(group(false, { retired: true }))).toBe(false);
    expect(perShareSettleAllowed(null)).toBe(false);
  });
});

describe('booksClosable', () => {
  it('false until every balance is exactly 0', () => {
    expect(booksClosable(exps, splits, members, [tr('A', 'B', 100)])).toBe(false);
    expect(booksClosable(exps, splits, members, [tr('A', 'B', 100), tr('C', 'B', 99.99)])).toBe(false);
  });
  it('true when all nets are 0 and a transfer exists', () => {
    expect(booksClosable(exps, splits, members, [tr('A', 'B', 100), tr('C', 'B', 100)])).toBe(true);
  });
  it('true with re-routed payments that net to zero (paise-exact)', () => {
    // A owes B 33.33, C owes A 33.34 -> simplified: C pays B 33.33, C pays A 0.01.
    const e = [{ id: 'p', payer_id: 'B' }, { id: 'q', payer_id: 'A' }];
    const s = [
      { expense_id: 'p', debtor_id: 'A', share_amount: 33.33, status: 'pending' },
      { expense_id: 'q', debtor_id: 'C', share_amount: 33.34, status: 'pending' },
    ];
    expect(booksClosable(e, s, members, [tr('C', 'B', 33.33)])).toBe(false);
    expect(booksClosable(e, s, members, [tr('C', 'B', 33.33), tr('C', 'A', 0.01)])).toBe(true);
  });
  it('false without any transfer (nothing to close)', () => {
    const done = splits.map((s) => ({ ...s, status: 'done' }));
    expect(booksClosable(exps, done, members, [])).toBe(false);
  });
  it('false when a pending share involves a non-member', () => {
    const s = [...splits, { expense_id: 'e1', debtor_id: 'GONE', share_amount: 0, status: 'pending' }];
    expect(booksClosable(exps, s, members, [tr('A', 'B', 100), tr('C', 'B', 100)])).toBe(false);
  });
  it('ignores history-only settlement kinds', () => {
    const hist = { group_id: 'g', kind: 'transfer_closed', from_user: 'A', to_user: 'B', amount: 100 };
    expect(booksClosable(exps, splits, members, [hist])).toBe(false);
  });
});
