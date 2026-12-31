import { describe, it, expect } from 'vitest';
import { expenseLocked, leaveBlocked } from '../src/integrity.js';

const exp = { id: 'e1', group_id: 'g', payer_id: 'B', created_at: '2026-12-01T10:00:00Z' };
const sp = (debtor, status, amt = 100) => ({ expense_id: 'e1', debtor_id: debtor, share_amount: amt, status });
const pay = (kind, at, extra = {}) => ({ group_id: 'g', kind, from_user: 'A', to_user: 'B', amount: 100, created_at: at, ...extra });

describe('expenseLocked', () => {
  it('open while nothing is paid', () => {
    expect(expenseLocked(exp, [sp('B', 'done'), sp('A', 'pending')], [])).toBe(false);
  });
  it("the payer's own share being done does not lock", () => {
    expect(expenseLocked(exp, [sp('B', 'done')], [])).toBe(false);
  });
  it('locks once any other share is settled', () => {
    expect(expenseLocked(exp, [sp('B', 'done'), sp('A', 'done')], [])).toBe(true);
  });
  it('locks once a simplified payment is recorded after it', () => {
    expect(expenseLocked(exp, [sp('A', 'pending')], [pay('transfer', '2026-12-02T00:00:00Z')])).toBe(true);
    expect(expenseLocked(exp, [sp('A', 'pending')], [pay('transfer_closed', '2026-12-02T00:00:00Z')])).toBe(true);
  });
  it('a payment from BEFORE the expense does not lock it', () => {
    expect(expenseLocked(exp, [sp('A', 'pending')], [pay('transfer', '2026-11-30T00:00:00Z')])).toBe(false);
  });
  it('history-only settlement kinds and other groups do not lock', () => {
    expect(expenseLocked(exp, [sp('A', 'pending')], [pay('manual', '2026-12-02T00:00:00Z'), pay('simplified', '2026-12-02T00:00:00Z')])).toBe(false);
    expect(expenseLocked(exp, [sp('A', 'pending')], [pay('transfer', '2026-12-02T00:00:00Z', { group_id: 'other' })])).toBe(false);
  });
  it('an expense with no other shares is never payment-locked', () => {
    expect(expenseLocked(exp, [], [pay('transfer', '2026-12-02T00:00:00Z')])).toBe(false);
    expect(expenseLocked(exp, [sp('B', 'done')], [pay('transfer', '2026-12-02T00:00:00Z')])).toBe(false);
  });
  it('null expense is not locked', () => {
    expect(expenseLocked(null, [], [])).toBe(false);
  });
});

describe('leaveBlocked', () => {
  const exps = [exp];
  it('free to leave when everything is settled', () => {
    expect(leaveBlocked('A', exps, [sp('B', 'done'), sp('A', 'done')], [])).toBe(false);
  });
  it('blocked while you owe a share', () => {
    expect(leaveBlocked('A', exps, [sp('B', 'done'), sp('A', 'pending')], [])).toBe(true);
  });
  it('blocked while someone owes you (you paid)', () => {
    expect(leaveBlocked('B', exps, [sp('B', 'done'), sp('A', 'pending')], [])).toBe(true);
  });
  it('an uninvolved member may leave', () => {
    expect(leaveBlocked('C', exps, [sp('B', 'done'), sp('A', 'pending')], [])).toBe(false);
  });
  it('a zero share does not block', () => {
    expect(leaveBlocked('A', exps, [sp('A', 'pending', 0)], [])).toBe(false);
  });
  it('blocked while a counted simplified payment involves you', () => {
    expect(leaveBlocked('A', exps, [], [pay('transfer', '2026-12-02T00:00:00Z')])).toBe(true);
    expect(leaveBlocked('B', exps, [], [pay('transfer', '2026-12-02T00:00:00Z')])).toBe(true);
    expect(leaveBlocked('A', exps, [], [pay('transfer_closed', '2026-12-02T00:00:00Z')])).toBe(false); // books closed
  });
});
