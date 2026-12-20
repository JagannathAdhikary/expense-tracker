// Pure math for the vertical "cycle wheel" picker (DOM-free, unit-tested).
// The wheel is a circular list: `offset` is a real-valued position measured in items, so
// scrolling past the last option wraps to the first.

export const ITEM_H = 46; // px per row

export const wrapIndex = (i, n) => (n > 0 ? ((i % n) + n) % n : 0);

// Signed shortest distance (in rows) from the wheel's centre to item `i`, on the circle.
// Range is [-n/2, n/2): items above centre are negative, below are positive.
export function circDist(i, offset, n) {
  if (n <= 0) return 0;
  let d = (((i - offset) % n) + n) % n;
  if (d >= n / 2) d -= n;
  return d;
}

// The item index sitting at the centre once the wheel comes to rest at `offset`.
export const snapIndex = (offset, n) => wrapIndex(Math.round(offset), n);

// Where a release at `offset` with velocity `v` (rows/ms) should glide to (an integer row).
export function flingTarget(offset, v) {
  const rows = Math.max(-18, Math.min(18, v * 520)); // longer glide for long lists; capped so one flick can't spin forever
  return Math.round(offset + rows);
}

// Arc layout. Rows sit on a true circle whose centre is on a screen edge, so scrolling sweeps
// them round a half-circle. `d` is the row's distance from the focused row (see circDist) and
// `R` the circle's radius in px. The angle between rows is derived from `R` so neighbours stay
// a fixed ~48px apart whatever the radius (a smaller circle just packs them at a bigger angle).
export const ROW_GAP = 48;
export const rowStep = (R) => Math.asin(Math.min(1, ROW_GAP / R)); // radians between rows
export const MAX_ROWS = 3.1; // rows further than this from the focus are hidden
export function arcItem(d, R) {
  const a = Math.abs(d);
  const th = d * rowStep(R);
  return {
    x: R * Math.cos(th), // distance from the circle's edge: the focused row is farthest out
    y: R * Math.sin(th),
    scale: Math.max(0.7, 1 - 0.08 * a),
    opacity: a > MAX_ROWS ? 0 : Math.max(0, 1 - 0.27 * a),
  };
}

// Ease-out used when gliding to a target.
export const easeOut = (t) => 1 - Math.pow(1 - t, 4);

// Glide duration for a distance of `rows` rows (ms).
export const glideMs = (rows) => Math.max(200, Math.min(900, 220 + Math.abs(rows) * 60));
