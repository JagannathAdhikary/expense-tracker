// Pure tweening helpers for number animations (the count-up on totals). DOM-free so the
// maths is unit-tested; src/motion.js drives them with requestAnimationFrame.

/** Ease-out cubic: fast start, soft landing. t is clamped to [0, 1]. */
export function easeOutCubic(t) {
  const x = Math.min(1, Math.max(0, t));
  return 1 - (1 - x) ** 3;
}

/**
 * The value `p` (0..1, already eased) of the way from `from` to `to`, in rupees,
 * interpolated in whole paise so every frame shows a real amount (no float noise
 * like 12.300000001) and the last frame is exactly `to`.
 */
export function tweenPaise(from, to, p) {
  if (p >= 1) return to;
  if (p <= 0) return from;
  const a = Math.round(from * 100);
  const b = Math.round(to * 100);
  return Math.round(a + (b - a) * p) / 100;
}
