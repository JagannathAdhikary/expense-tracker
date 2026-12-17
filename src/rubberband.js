// Pure maths for the rubber-band overscroll on the group page (DOM-free, unit-tested).
//
//   resist(raw)   — how far the page is DISPLACED for a raw finger/wheel drag past the edge.
//                   Starts 1:1 then tightens toward `limit`, so it feels like stretching
//                   rubber instead of a hard wall.
//   unresist(d)   — inverse of resist (resume a drag from a mid-spring offset).
//   springStep()  — one integration step of a critically-damped spring pulling the offset
//                   back to 0: fastest return with no overshoot (a bounce past the edge on the
//                   way back would read as a glitch, not rubber).

export const RB_LIMIT = 140; // px: the displacement never reaches this, however far you pull

export function resist(raw, limit = RB_LIMIT) {
  if (!(raw > 0)) return 0;
  return limit * (1 - 1 / (raw / limit + 1));
}

export function unresist(d, limit = RB_LIMIT) {
  if (!(d > 0)) return 0;
  const c = Math.min(d, limit * 0.999); // d can't reach the asymptote
  return limit * (c / (limit - c));
}

// Semi-implicit Euler. k = stiffness, c = damping (c = 2·√k is critical damping).
export function springStep({ x, v }, dt, { k = 170, c = 2 * Math.sqrt(170) } = {}) {
  const nv = v + (-k * x - c * v) * dt;
  return { x: x + nv * dt, v: nv };
}

export const settled = ({ x, v }) => Math.abs(x) < 0.3 && Math.abs(v) < 5;
