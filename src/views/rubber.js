// Rubber-band overscroll for the ordinary screens (home, category, analytics, add/edit, group
// settings, new group) — the same feel as the group page (which has its own cover-stretching
// version in views/groups.js). Pulling past the top drags the content down, past the bottom drags
// it up, along the resisted curve in ../rubberband.js, then springs back with no overshoot.
// Touch + wheel/trackpad. Fixed bits (FAB, back-to-top) stay put; CSS in styles.css (.rb-on).
// Together with `overscroll-behavior-y:none` on <html>, this also means no browser pull-to-refresh.
// To remove: delete this file, its init call in main.js and the `.rb-on` rules in styles.css.

import { $ } from '../dom.js';
import { resist, unresist, springStep, settled } from '../rubberband.js';

const SCREENS = ['home', 'catview', 'analytics', 'add', 'groupSettings', 'newGroup'];
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Is there an inner vertical scroller under the finger that can still scroll the way it's being
// pulled? Then the gesture belongs to it, not to the page.
function innerScrollerOwns(target, scr, down) {
  for (let el = target; el && el !== scr; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    const oy = getComputedStyle(el).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
      const atEdge = down ? el.scrollTop <= 0 : el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      if (!atEdge) return true;
    }
  }
  return false;
}

function bind(scr) {
  let dir = 0; // 1 = pulling down past the top, -1 = pulling up past the bottom
  let anchor = 0;
  let lastY = 0;
  let off = 0;
  let raf = 0;
  let wheelAcc = 0;
  let wheelT = 0;
  let blocked = false; // this touch started in a scroller that owns it

  const enabled = () => scr.classList.contains('active') && !reducedMotion();
  // Listen on the document so a pull that starts in the empty area below a short page still counts;
  // overlays (dialogs, wheels, sheets) are separate body children, so they're left alone.
  const mine = (t) => scr.contains(t) || t === document.body || t === document.documentElement;
  const atTop = () => (window.scrollY || 0) <= 0;
  const atBottom = () => (window.scrollY || 0) + window.innerHeight >= document.documentElement.scrollHeight - 1;
  const apply = (d, direction) => {
    off = d;
    scr.style.setProperty('--rb', `${(direction * d).toFixed(2)}px`);
    scr.classList.toggle('rb-on', d > 0);
  };
  const stopSpring = () => cancelAnimationFrame(raf);
  const release = () => {
    stopSpring();
    const d0 = dir;
    let s = { x: off, v: 0 };
    let last = performance.now();
    const step = (now) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      s = springStep(s, dt);
      if (settled(s)) {
        apply(0, d0);
        dir = 0;
        wheelAcc = 0;
        return;
      }
      apply(Math.max(0, s.x), d0);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };

  document.addEventListener('touchstart', (e) => {
    if (!enabled() || !mine(e.target)) return;
    lastY = e.touches[0].clientY;
    blocked = false;
    if (off > 0 && dir) {
      stopSpring(); // caught mid-spring: resume from where it is
      const raw = unresist(off);
      anchor = dir === 1 ? lastY - raw : lastY + raw;
    }
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!enabled() || blocked || !(dir || mine(e.target))) return;
    const y = e.touches[0].clientY;
    if (!dir) {
      const down = y > lastY;
      if ((atTop() && down) || (atBottom() && y < lastY)) {
        if (innerScrollerOwns(e.target, scr, down)) { blocked = true; lastY = y; return; }
        dir = down ? 1 : -1;
        anchor = lastY;
      }
    }
    if (dir) {
      const raw = dir === 1 ? y - anchor : anchor - y;
      if (raw <= 0) { apply(0, dir); dir = 0; }
      else {
        if (e.cancelable) e.preventDefault(); // stop the browser's own bounce / pull-to-refresh
        apply(resist(raw), dir);
      }
    }
    lastY = y;
  }, { passive: false });
  const end = () => { if (dir) release(); };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });

  document.addEventListener('wheel', (e) => {
    if (!enabled() || e.ctrlKey || !(dir || mine(e.target))) return;
    if (!dir) {
      if (atTop() && e.deltaY < 0) dir = 1;
      else if (atBottom() && e.deltaY > 0) dir = -1;
      else return;
      if (innerScrollerOwns(e.target, scr, dir === 1)) { dir = 0; return; }
      wheelAcc = 0;
    } else if (raf && off > 0 && wheelAcc === 0) {
      stopSpring();
      wheelAcc = unresist(off);
    }
    wheelAcc += (dir === 1 ? -e.deltaY : e.deltaY) * 0.6;
    if (wheelAcc <= 0) { wheelAcc = 0; apply(0, dir); dir = 0; return; }
    e.preventDefault();
    stopSpring();
    apply(resist(wheelAcc), dir);
    clearTimeout(wheelT);
    wheelT = setTimeout(release, 110);
  }, { passive: false });
}

export function initScreenRubberBand() {
  SCREENS.forEach((id) => {
    const scr = $(id);
    if (scr) bind(scr);
  });
}
