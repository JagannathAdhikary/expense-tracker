import { describe, it, expect } from 'vitest';
import { resist, unresist, springStep, settled, RB_LIMIT } from '../src/rubberband.js';

describe('resist', () => {
  it('is 0 for no/negative drag', () => {
    expect(resist(0)).toBe(0);
    expect(resist(-30)).toBe(0);
    expect(resist(NaN)).toBe(0);
  });
  it('starts ~1:1 so the page follows the finger at first', () => {
    expect(resist(2)).toBeGreaterThan(1.9);
    expect(resist(2)).toBeLessThan(2);
  });
  it('is strictly increasing but never reaches the limit', () => {
    let prev = 0;
    for (const raw of [5, 20, 60, 140, 400, 2000, 1e6]) {
      const d = resist(raw);
      expect(d).toBeGreaterThan(prev);
      expect(d).toBeLessThan(RB_LIMIT);
      prev = d;
    }
  });
  it('gets harder to pull the further you go (diminishing returns)', () => {
    const first = resist(50) - resist(0);
    const later = resist(250) - resist(200);
    expect(later).toBeLessThan(first);
  });
});

describe('unresist', () => {
  it('round-trips resist', () => {
    for (const raw of [1, 10, 55, 140, 300]) {
      expect(unresist(resist(raw))).toBeCloseTo(raw, 6);
    }
  });
  it('is safe at/after the asymptote', () => {
    expect(unresist(0)).toBe(0);
    expect(Number.isFinite(unresist(RB_LIMIT))).toBe(true);
    expect(Number.isFinite(unresist(RB_LIMIT + 50))).toBe(true);
  });
});

describe('springStep', () => {
  const run = (x0) => {
    let s = { x: x0, v: 0 };
    let min = x0;
    let steps = 0;
    while (!settled(s) && steps < 600) {
      s = springStep(s, 1 / 60);
      min = Math.min(min, s.x);
      steps++;
    }
    return { s, min, steps };
  };
  it('returns to rest in well under a second at 60fps', () => {
    for (const x0 of [10, 60, 139]) {
      const { steps } = run(x0);
      expect(steps).toBeLessThan(60);
    }
  });
  it('never overshoots past 0 (no bounce back through the edge)', () => {
    for (const x0 of [10, 60, 139]) {
      expect(run(x0).min).toBeGreaterThanOrEqual(-0.5);
    }
  });
  it('stays stable with a long frame (dt capped by caller, but must not explode at 32ms)', () => {
    let s = { x: 100, v: 0 };
    for (let i = 0; i < 80; i++) s = springStep(s, 0.032);
    expect(Math.abs(s.x)).toBeLessThan(1);
  });
});
