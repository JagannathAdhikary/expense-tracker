import { describe, it, expect } from 'vitest';
import { computeSplits, netBetween, groupNetsPaise, simplifiedForUser } from '../src/split.js';
import { loggedBy, addedOnBehalf, canManageExpense, initialSplitRows, resolvePayer } from '../src/payer.js';

describe('loggedBy / addedOnBehalf', () => {
  it('older rows without created_by are treated as logged by the payer', () => {
    const old = { id: 'e', payer_id: 'B' };
    expect(loggedBy(old)).toBe('B');
    expect(addedOnBehalf(old)).toBe(false);
  });
  it('detects an expense added on the payer’s behalf', () => {
    expect(addedOnBehalf({ payer_id: 'B', created_by: 'J' })).toBe(true);
    expect(addedOnBehalf({ payer_id: 'J', created_by: 'J' })).toBe(false);
  });
});

describe('canManageExpense', () => {
  const exp = { payer_id: 'B', created_by: 'J' };
  it('the payer and the logger may manage it; nobody else', () => {
    expect(canManageExpense(exp, 'B')).toBe(true);
    expect(canManageExpense(exp, 'J')).toBe(true);
    expect(canManageExpense(exp, 'S')).toBe(false);
    expect(canManageExpense(exp, null)).toBe(false);
  });
  it('old rows: only the payer', () => {
    expect(canManageExpense({ payer_id: 'B' }, 'B')).toBe(true);
    expect(canManageExpense({ payer_id: 'B' }, 'J')).toBe(false);
  });
});

describe('initialSplitRows', () => {
  it("settles the PAYER's own share, not the logger's", () => {
    const shares = [
      { userId: 'J', share: 300 },
      { userId: 'B', share: 300 },
      { userId: 'S', share: 300 },
    ];
    const rows = initialSplitRows('e1', shares, 'B', '2026-12-30T10:00:00Z');
    expect(rows.find((r) => r.debtor_id === 'B')).toMatchObject({ status: 'done', settled_at: '2026-12-30T10:00:00Z' });
    expect(rows.find((r) => r.debtor_id === 'J')).toMatchObject({ status: 'pending', settled_at: null });
    expect(rows.reduce((s, r) => s + r.share_amount, 0)).toBe(900);
  });
});

describe('resolvePayer', () => {
  it('keeps a chosen payer who is still in the split, else falls back to me', () => {
    expect(resolvePayer('B', ['J', 'B'], 'J')).toBe('B');
    expect(resolvePayer('B', ['J', 'S'], 'J')).toBe('J');
    expect(resolvePayer(null, ['J', 'B'], 'J')).toBe('J');
  });
});

describe('balances when the logger is not the payer', () => {
  // Jaggu logs ₹900 breakfast that Bikram paid, split equally between J, B, S.
  const members = ['J', 'B', 'S'];
  const exps = [{ id: 'e1', group_id: 'g', payer_id: 'B', created_by: 'J' }];
  const shares = computeSplits({ amount: 900, members, mode: 'equal', payerId: 'B' });
  const splits = initialSplitRows('e1', shares, 'B');

  it('everyone except the payer owes the payer — the logger included', () => {
    expect(netBetween(exps, splits, 'J', 'B')).toBe(300); // J owes B
    expect(netBetween(exps, splits, 'S', 'B')).toBe(300); // S owes B
    expect(netBetween(exps, splits, 'J', 'S')).toBe(0); // logging creates no J↔S debt
  });

  it('group nets credit the payer and reconcile to zero', () => {
    const nets = groupNetsPaise(exps, splits, members);
    expect(nets.get('B')).toBe(-60000);
    expect(nets.get('J')).toBe(30000);
    expect(nets.get('S')).toBe(30000);
    expect([...nets.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('a logger who takes no share owes nothing', () => {
    const shares2 = computeSplits({ amount: 600, members: ['B', 'S'], mode: 'equal', payerId: 'B' });
    const splits2 = initialSplitRows('e1', shares2, 'B');
    expect(netBetween(exps, splits2, 'J', 'B')).toBe(0);
    expect(simplifiedForUser(exps, splits2, members, 'J')).toEqual({ owe: [], owed: [] });
    expect(simplifiedForUser(exps, splits2, members, 'S').owe).toEqual([{ toId: 'B', amount: 300 }]);
  });

  it('the rounding remainder goes to the payer', () => {
    const odd = computeSplits({ amount: 100, members, mode: 'equal', payerId: 'B' });
    const b = odd.find((s) => s.userId === 'B').share;
    expect(b).toBeGreaterThan(odd.find((s) => s.userId === 'J').share);
    expect(odd.reduce((s, x) => s + Math.round(x.share * 100), 0)).toBe(10000);
  });
});
