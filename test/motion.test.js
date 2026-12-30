import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { easeOutCubic, tweenPaise } from '../src/tween.js';
import { createActivityTracker } from '../src/activity.js';

describe('easeOutCubic', () => {
  it('starts at 0, ends at 1, and is clamped', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(-2)).toBe(0);
    expect(easeOutCubic(3)).toBe(1);
  });
  it('front-loads progress (ease-out)', () => {
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
  });
});

describe('tweenPaise', () => {
  it('returns the endpoints exactly', () => {
    expect(tweenPaise(10, 1719.3, 0)).toBe(10);
    expect(tweenPaise(10, 1719.3, 1)).toBe(1719.3);
  });
  it('every frame is a whole-paise amount', () => {
    for (let i = 1; i < 20; i++) {
      const v = tweenPaise(0.07, 1234.56, i / 20);
      expect(Math.round(v * 100)).toBeCloseTo(v * 100, 6);
    }
  });
  it('counts down as well as up', () => {
    const mid = tweenPaise(500, 100, 0.5);
    expect(mid).toBe(300);
  });
});

describe('activity tracker', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = () => {
    const seen = [];
    const t = createActivityTracker({ delay: 100, minShow: 400, timers: globalThis, now: () => Date.now() });
    t.subscribe((v) => seen.push(v));
    return { t, seen };
  };

  it('never shows for work that finishes before the delay', () => {
    const { t, seen } = make();
    const end = t.start();
    vi.advanceTimersByTime(60);
    end();
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([]);
    expect(t.visible).toBe(false);
  });

  it('shows after the delay and stays for at least minShow', () => {
    const { t, seen } = make();
    const end = t.start();
    vi.advanceTimersByTime(120);
    expect(seen).toEqual([true]);
    end(); // finished 20ms after showing
    vi.advanceTimersByTime(300);
    expect(t.visible).toBe(true); // still within minShow
    vi.advanceTimersByTime(200);
    expect(seen).toEqual([true, false]);
  });

  it('overlapping work keeps one continuous bar', () => {
    const { t, seen } = make();
    const a = t.start();
    vi.advanceTimersByTime(150);
    const b = t.start();
    a();
    vi.advanceTimersByTime(1000);
    expect(t.visible).toBe(true); // b still running
    b();
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([true, false]);
  });

  it('new work during the hide wait cancels the hide', () => {
    const { t, seen } = make();
    const a = t.start();
    vi.advanceTimersByTime(150);
    a();
    vi.advanceTimersByTime(100);
    const b = t.start();
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([true]);
    b();
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([true, false]);
  });

  it('end() is idempotent and track() passes results through', async () => {
    const { t } = make();
    const end = t.start();
    end();
    end();
    expect(t.inflight).toBe(0);
    await expect(t.track(Promise.resolve(42))).resolves.toBe(42);
    await expect(t.track(Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(t.inflight).toBe(0);
  });
});
