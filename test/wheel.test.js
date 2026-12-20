import { describe, it, expect } from 'vitest';
import { wrapIndex, circDist, snapIndex, flingTarget, arcItem, glideMs, rowStep, ROW_GAP } from '../src/wheel.js';

describe('wheel math', () => {
  it('wrapIndex cycles both directions', () => {
    expect(wrapIndex(0, 5)).toBe(0);
    expect(wrapIndex(5, 5)).toBe(0);
    expect(wrapIndex(-1, 5)).toBe(4);
    expect(wrapIndex(12, 5)).toBe(2);
    expect(wrapIndex(3, 0)).toBe(0);
  });
  it('circDist picks the shortest way round', () => {
    expect(circDist(1, 0, 6)).toBe(1);
    expect(circDist(5, 0, 6)).toBe(-1); // last item is just above the first
    expect(circDist(0, 5, 6)).toBe(1); // …and the first is just below the last
    expect(circDist(2, 2, 6)).toBe(0);
    expect(circDist(0, 5.4, 6)).toBeCloseTo(0.6);
  });
  it('snapIndex wraps negative / large offsets', () => {
    expect(snapIndex(-0.4, 5)).toBe(0);
    expect(snapIndex(-0.6, 5)).toBe(4);
    expect(snapIndex(7.2, 5)).toBe(2);
  });
  it('flingTarget is capped and integer', () => {
    expect(Number.isInteger(flingTarget(2.3, 0.01))).toBe(true);
    expect(flingTarget(0, 10)).toBe(18);
    expect(flingTarget(0, -10)).toBe(-18);
    expect(flingTarget(3.2, 0)).toBe(3);
  });
  it('arcItem puts the focused row farthest out on a true circle and sweeps the rest round it', () => {
    const R = 110;
    const c = arcItem(0, R);
    expect(c.x).toBeCloseTo(R);
    expect(c.y).toBeCloseTo(0);
    expect(c.scale).toBe(1);
    expect(c.opacity).toBe(1);
    const dn = arcItem(1, R);
    const up = arcItem(-1, R);
    expect(up.y).toBeCloseTo(-dn.y); // symmetric about the focus
    expect(dn.x).toBeCloseTo(up.x);
    expect(dn.x).toBeLessThan(R); // neighbours curve back toward the edge
    expect(Math.hypot(dn.x, dn.y)).toBeCloseTo(R); // …staying exactly on the circle
    expect(Math.hypot(arcItem(2.5, R).x, arcItem(2.5, R).y)).toBeCloseTo(R);
    expect(dn.opacity).toBeLessThan(1);
    expect(arcItem(4, R).opacity).toBe(0);
  });
  it('rowStep keeps neighbours ROW_GAP apart vertically for any radius', () => {
    for (const R of [80, 110, 150, 220]) expect(R * Math.sin(rowStep(R))).toBeCloseTo(ROW_GAP);
    expect(rowStep(40)).toBeCloseTo(Math.PI / 2); // tiny radius clamps instead of NaN
  });
  it('glideMs is bounded', () => {
    expect(glideMs(0)).toBe(220);
    expect(glideMs(100)).toBe(900);
  });
});
