// Motion helpers (DOM side). The pure maths lives in tween.js / activity.js; this module
// paints it. Everything respects prefers-reduced-motion: helpers jump straight to the
// end state and the CSS motion layer (styles.css "Motion system") switches itself off.

import { activity } from './activity.js';
import { easeOutCubic, tweenPaise } from './tween.js';

export const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const root = () => document.documentElement;

// ---- Activity bar: the thin progress line shown while the cloud is working ----------
export function initMotion() {
  if (document.getElementById('activityBar')) return;
  const bar = document.createElement('div');
  bar.id = 'activityBar';
  bar.className = 'activity-bar';
  bar.setAttribute('aria-hidden', 'true');
  document.body.appendChild(bar);
  activity.subscribe((on) => bar.classList.toggle('on', on));
}

// ---- Screen direction: forward pushes slide in from the right, back from the left ----
export function setNavDirection(dir) {
  root().dataset.nav = dir; // 'fwd' | 'back' | 'root'
}

// ---- List entrance: a short staggered rise (or a sideways slide on month change) ----
// Sets a flag the CSS keys off; rows rendered while it's up play their entrance once.
let enterTimer = 0;
export function playEnter(kind = 'rise') {
  if (reducedMotion()) return;
  root().dataset.enter = kind; // 'rise' | 'next' | 'prev'
  clearTimeout(enterTimer);
  enterTimer = setTimeout(() => delete root().dataset.enter, 1000);
}

// ---- Count-up: animate a figure from what was last shown under `key` to `value` ------
// `html(v)` renders a value; the last frame is always exactly html(value).
const lastShown = new Map();
const rafs = new WeakMap();
export function countTo(el, key, value, html, ms = 650) {
  if (!el) return;
  const from = lastShown.has(key) ? lastShown.get(key) : 0;
  lastShown.set(key, value);
  cancelAnimationFrame(rafs.get(el) || 0);
  if (reducedMotion() || from === value) {
    el.innerHTML = html(value);
    return;
  }
  const t0 = performance.now();
  const step = (now) => {
    const p = easeOutCubic((now - t0) / ms);
    el.innerHTML = html(tweenPaise(from, value, p));
    if (p < 1) rafs.set(el, requestAnimationFrame(step));
  };
  el.innerHTML = html(from);
  rafs.set(el, requestAnimationFrame(step));
}

// ---- Removal: fold a row (or its whole day group, if it's the last one) away --------
export function collapseOut(row) {
  if (!row || reducedMotion() || !row.animate) return Promise.resolve();
  // Rows with swipe actions live inside a .swipe-row wrapper (card + tray) — fold that.
  const item = row.closest('.swipe-row') || row;
  const group = row.matches('.txn') ? row.closest('.date-group') : null;
  const siblings = group ? group.querySelectorAll('.date-entries .txn').length : 0;
  const el = group && siblings <= 1 ? group : item;
  const h = el.offsetHeight;
  el.style.overflow = 'hidden';
  const anim = el.animate(
    [
      { height: `${h}px`, opacity: 1, transform: 'none' },
      { height: `${h}px`, opacity: 0, transform: 'translateX(-32px)', offset: 0.45 },
      { height: '0px', opacity: 0, transform: 'translateX(-32px)', paddingTop: '0px', paddingBottom: '0px', marginTop: '0px', marginBottom: '0px' },
    ],
    { duration: 380, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'forwards' },
  );
  return anim.finished.catch(() => {});
}

// ---- Busy buttons: inline spinner + disabled while an async action runs -------------
export function setBusy(btn, on) {
  if (!btn) return;
  btn.classList.toggle('is-busy', on);
  btn.disabled = on;
  if (on) btn.setAttribute('aria-busy', 'true');
  else btn.removeAttribute('aria-busy');
}

/** Run `fn` with `btn` in its busy state; ignores taps while it's already running. */
export async function withBusy(btn, fn) {
  if (btn?.classList.contains('is-busy')) return undefined;
  setBusy(btn, true);
  try {
    return await fn();
  } finally {
    setBusy(btn, false);
  }
}
