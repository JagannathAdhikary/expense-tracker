import { describe, it, expect } from 'vitest';
import { localDay, nextFlags, layoutMessages, hueOf } from '../src/chatmodel.js';

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0).toISOString();
const msg = (sender, when) => ({ sender_id: sender, created_at: when });

describe('chatmodel', () => {
  it('localDay formats the local calendar day', () => {
    expect(localDay(at(2026, 3, 5))).toBe('2026-03-05');
  });

  it('first message starts a run and a day', () => {
    expect(nextFlags(null, msg('a', at(2026, 1, 1)))).toEqual({ newDay: true, start: true });
  });

  it('same sender same day continues the run', () => {
    expect(nextFlags(msg('a', at(2026, 1, 1, 9)), msg('a', at(2026, 1, 1, 10)))).toEqual({ newDay: false, start: false });
  });

  it('different sender starts a run without a new day', () => {
    expect(nextFlags(msg('a', at(2026, 1, 1)), msg('b', at(2026, 1, 1)))).toEqual({ newDay: false, start: true });
  });

  it('a new day always starts a run, even for the same sender', () => {
    expect(nextFlags(msg('a', at(2026, 1, 1)), msg('a', at(2026, 1, 2)))).toEqual({ newDay: true, start: true });
  });

  it('layout marks run starts and ends', () => {
    const l = layoutMessages([msg('a', at(2026, 1, 1)), msg('a', at(2026, 1, 1)), msg('b', at(2026, 1, 1)), msg('a', at(2026, 1, 2))]);
    expect(l.map((x) => [x.start, x.end])).toEqual([[true, false], [false, true], [true, true], [true, true]]);
    expect(l.map((x) => x.newDay)).toEqual([true, false, false, true]);
  });

  it('breakAt splits a run', () => {
    const l = layoutMessages([msg('a', at(2026, 1, 1)), msg('a', at(2026, 1, 1)), msg('a', at(2026, 1, 1))], { breakAt: 2 });
    expect(l.map((x) => [x.start, x.end])).toEqual([[true, false], [false, true], [true, true]]);
  });

  it('hueOf is stable and in range', () => {
    expect(hueOf('user-1')).toBe(hueOf('user-1'));
    const h = hueOf('another-user');
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(360);
  });
});
