import { describe, it, expect } from 'vitest';
import { hhmm, fromMs, normalizeTime, effectiveTime, format12, spentTs, isMissingSpentAt, stripSpentAt } from '../src/spenttime.js';

describe('hhmm / fromMs', () => {
  it('formats local time without seconds, zero-padded', () => {
    expect(hhmm(new Date(2026, 0, 5, 9, 5, 59))).toBe('09:05');
    expect(fromMs(new Date(2026, 0, 5, 23, 59).getTime())).toBe('23:59');
    expect(fromMs('nope')).toBeNull();
  });
});

describe('normalizeTime', () => {
  it('accepts HH:MM, H:MM and Postgres HH:MM:SS', () => {
    expect(normalizeTime('13:45')).toBe('13:45');
    expect(normalizeTime('9:05')).toBe('09:05');
    expect(normalizeTime('13:45:00')).toBe('13:45');
    expect(normalizeTime('13:45:10.5')).toBe('13:45');
  });
  it('rejects junk and out-of-range values', () => {
    for (const bad of ['', null, undefined, '24:00', '12:60', 'ab:cd', '1345']) expect(normalizeTime(bad)).toBeNull();
  });
});

describe('effectiveTime', () => {
  it('prefers the stored time, else falls back to the saved-at time', () => {
    const ms = new Date(2026, 0, 5, 18, 7).getTime();
    expect(effectiveTime('08:30', ms)).toBe('08:30');
    expect(effectiveTime(null, ms)).toBe('18:07');
    expect(effectiveTime(undefined, undefined)).toBeNull();
  });
});

describe('format12', () => {
  it('renders 12-hour with am/pm', () => {
    expect(format12('00:05')).toBe('12:05 am');
    expect(format12('12:00')).toBe('12:00 pm');
    expect(format12('13:30')).toBe('1:30 pm');
    expect(format12('09:15')).toBe('9:15 am');
    expect(format12('x')).toBe('');
  });
});

describe('spentTs', () => {
  it('orders same-day entries by time, and days before times', () => {
    const a = spentTs('2026-03-10', '09:00');
    const b = spentTs('2026-03-10', '18:30');
    const c = spentTs('2026-03-11', '00:01');
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
  });
  it('uses the legacy fallback time-of-day on the spend date', () => {
    const saved = new Date(2026, 2, 20, 14, 5).getTime(); // saved on a different day
    expect(spentTs('2026-03-10', null, saved)).toBe(new Date(2026, 2, 10, 14, 5).getTime());
  });
  it('falls back to midnight when there is no time at all', () => {
    expect(spentTs('2026-03-10', null)).toBe(new Date(2026, 2, 10).getTime());
  });
});

describe('missing-column fallback', () => {
  it('detects a spent_at schema error and strips the field', () => {
    expect(isMissingSpentAt({ message: "Could not find the 'spent_at' column of 'group_expenses' in the schema cache" })).toBe(true);
    expect(isMissingSpentAt({ message: 'permission denied' })).toBe(false);
    expect(isMissingSpentAt(null)).toBe(false);
    expect(stripSpentAt({ a: 1, spent_at: '10:00' })).toEqual({ a: 1 });
    expect(stripSpentAt([{ a: 1, spent_at: null }, { b: 2 }])).toEqual([{ a: 1 }, { b: 2 }]);
  });
});
