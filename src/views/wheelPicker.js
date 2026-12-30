// Half-circle "cycle wheel" picker used by the add-expense Category / Payment pills.
//
// At rest the form shows the selected option as a pill. Tapping it — or starting a vertical drag
// on it — fans every option out along a half-circle centred on the screen edge (left edge for
// Category, right edge for Payment), over a blurred page. Dragging up/down sweeps the options
// round the arc and wraps (last → first). Lifting your finger after a tap closes it on the
// focused option (so does the backdrop); press → drag → release picks in one gesture.
// Maths lives in ../wheel.js (pure + tested); this file is only DOM and pointer plumbing.

import { ITEM_H, MAX_ROWS, rowStep, circDist, snapIndex, flingTarget, arcItem, easeOut, glideMs } from '../wheel.js';

const R = 150; // radius of the arc (px)
const OFF = 70; // how far past the screen edge the circle's centre sits — less than a half-circle shows, the focused row sits R − OFF from the edge
const M = 12; // minimum gap to the screen edge
const lerp = (a, b, t) => a + (b - a) * t;

let back = null;
let wheel = null;
let S = null; // the open session, or null

function ensureDom() {
  if (wheel) return;
  back = document.createElement('div');
  back.className = 'wheel-back';
  wheel = document.createElement('div');
  wheel.className = 'wheel';
  wheel.setAttribute('role', 'listbox');
  document.body.append(back, wheel);
  // pointerdown on the wheel starts a drag; on the backdrop it arms a "tap to close".
  wheel.addEventListener('pointerdown', (e) => {
    if (!S || S.closing) return;
    beginDrag(e.clientY);
  });
  back.addEventListener('pointerdown', (e) => {
    if (!S || S.closing) return;
    beginDrag(e.clientY, true);
  });
  // Mouse wheel / trackpad scroll.
  const onWheel = (e) => {
    if (!S || S.closing) return;
    e.preventDefault();
    stopGlide();
    S.offset += e.deltaY / (ITEM_H * 1.6);
    render();
    clearTimeout(S.wheelT);
    S.wheelT = setTimeout(() => glide(Math.round(S.offset)), 140);
  };
  wheel.addEventListener('wheel', onWheel, { passive: false });
  back.addEventListener('wheel', onWheel, { passive: false });
}

function render() {
  if (!S) return;
  const { W, cy, pillCy, h, side, sp } = S;
  S.els.forEach((el, i) => {
    const d = circDist(i, S.offset, S.n);
    const k = arcItem(d, R);
    const w = S.ws[i];
    const centre = Math.abs(d) < 0.5;
    const e = k.x - OFF; // distance of the row's near edge from the screen edge
    const target = side === 'left' ? e : W - e - w;
    const x = lerp(S.left0[i], target, sp);
    const y = lerp(pillCy, cy + k.y, sp) - h / 2;
    el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${lerp(1, k.scale, sp).toFixed(3)})`;
    el.style.opacity = (k.opacity * (centre ? 1 : sp)).toFixed(3);
    el.style.zIndex = String(10 - Math.round(Math.abs(d)));
    el.style.pointerEvents = k.opacity > 0.05 ? '' : 'none';
    el.classList.toggle('on', centre);
    el.setAttribute('aria-selected', centre ? 'true' : 'false');
  });
  // A tiny tick each time a new row passes the focus (Android; iOS ignores vibrate()).
  const r = Math.round(S.offset);
  if (S.lastTick !== undefined && r !== S.lastTick) navigator.vibrate?.(5);
  S.lastTick = r;
}

// Fan out (sp 0 → 1: every row stacked on the pill → spread along the arc) or collapse back.
function animateSpread(to, ms, then) {
  const sess = S;
  const from = sess.sp;
  const t0 = performance.now();
  const step = (now) => {
    if (S !== sess) return;
    const p = Math.min(1, (now - t0) / ms);
    sess.sp = lerp(from, to, easeOut(p));
    render();
    if (p < 1) requestAnimationFrame(step);
    else then?.();
  };
  requestAnimationFrame(step);
}

// ---- motion ------------------------------------------------------------------------
function stopGlide() {
  if (S?.raf) cancelAnimationFrame(S.raf);
  if (S) S.raf = 0;
}

function glide(target, then) {
  stopGlide();
  const from = S.offset;
  const dur = glideMs(target - from);
  const t0 = performance.now();
  const step = (now) => {
    if (!S) return;
    const p = Math.min(1, (now - t0) / dur);
    S.offset = from + (target - from) * easeOut(p);
    render();
    if (p < 1) S.raf = requestAnimationFrame(step);
    else {
      S.raf = 0;
      S.offset = target;
      render();
      then?.();
    }
  };
  S.raf = requestAnimationFrame(step);
}

// ---- drag ----------------------------------------------------------------------------
function beginDrag(y, onBackdrop = false) {
  stopGlide();
  clearTimeout(S.wheelT);
  S.drag = { y0: y, off0: S.offset, moved: false, samples: [{ y, t: performance.now() }], onBackdrop };
}

function moveDrag(y) {
  const d = S?.drag;
  if (!d) return;
  const dy = y - d.y0;
  if (Math.abs(dy) > 6) d.moved = true;
  if (!d.moved) return;
  S.offset = d.off0 - dy / ITEM_H;
  const now = performance.now();
  d.samples.push({ y, t: now });
  while (d.samples.length > 2 && now - d.samples[0].t > 90) d.samples.shift();
  render();
}

function endDrag(e) {
  const d = S?.drag;
  if (!d) return;
  S.drag = null;
  if (!d.moved) {
    // A tap (on the wheel or the backdrop): lifting the finger selects whatever is focused.
    return close();
  }
  const a = d.samples[0];
  const b = d.samples[d.samples.length - 1];
  const dt = b.t - a.t;
  // Rows per ms — but a pause before letting go means no fling.
  const idle = performance.now() - b.t > 80;
  const v = dt > 0 && !idle ? -(b.y - a.y) / ITEM_H / dt : 0;
  // Opened by dragging the pill (press → drag → release): releasing is the choice. Otherwise
  // the wheel stays up so you can flick again, and a tap confirms.
  if (S.fromDrag) glide(flingTarget(S.offset, v), close);
  else glide(flingTarget(S.offset, v));
}

const onMove = (e) => moveDrag(e.clientY);
const onUp = (e) => endDrag(e);
const onKey = (e) => {
  if (!S || S.closing) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    glide(Math.round(S.offset) + (e.key === 'ArrowDown' ? 1 : -1));
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    close();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    close(true);
  }
};

// ---- open / close --------------------------------------------------------------------
function open(anchor, cfg, onPick, hideEl = anchor, side = 'left') {
  ensureDom();
  if (S) return;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();

  const { items, selected } = cfg;
  const rect = anchor.getBoundingClientRect();
  const W = window.innerWidth;
  const Hh = window.innerHeight;
  const pillCx = rect.left + rect.width / 2;
  const pillCy = rect.top + rect.height / 2;
  // Keep the whole arc on screen: the wheel's centre height is the pill's, nudged if needed.
  const reach = R * Math.sin(MAX_ROWS * rowStep(R)) + rect.height / 2 + 8;
  const cy = Math.max(reach, Math.min(Hh - reach, pillCy));
  const centreX = side === 'left' ? -OFF : W + OFF; // the circle's centre, just off-screen

  wheel.textContent = '';
  wheel.style.setProperty('--wheel-glow', `radial-gradient(circle at ${centreX}px ${cy}px, rgba(255,255,255,.85) 0, rgba(255,255,255,.55) ${R * 0.8}px, rgba(255,255,255,0) ${R + 150}px)`);
  const glow = document.createElement('div');
  glow.className = 'wheel-dial';
  // A soft guide arc just outside the rows' near edges (concentric with them), fading out toward
  // its ends, with a dot marking the focused row. SVG so the curve stays crisp and true.
  const Rg = R - 14;
  const A = (66 * Math.PI) / 180;
  const px = (th) => (side === 'left' ? centreX + Rg * Math.cos(th) : centreX - Rg * Math.cos(th));
  const py = (th) => cy + Rg * Math.sin(th);
  const arc = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  arc.setAttribute('class', 'wheel-arc');
  arc.setAttribute('width', W);
  arc.setAttribute('height', Hh);
  arc.innerHTML =
    `<defs><linearGradient id="wheelArcGrad" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${py(-A)}" y2="${py(A)}">` +
    `<stop offset="0" style="stop-color:var(--accent)" stop-opacity="0"/><stop offset=".5" style="stop-color:var(--accent)" stop-opacity=".42"/>` +
    `<stop offset="1" style="stop-color:var(--accent)" stop-opacity="0"/></linearGradient></defs>` +
    `<path d="M ${px(-A)} ${py(-A)} A ${Rg} ${Rg} 0 0 ${side === 'left' ? 1 : 0} ${px(A)} ${py(A)}" fill="none" stroke="url(#wheelArcGrad)" stroke-width="2.5" stroke-linecap="round"/>`;
  const knob = document.createElement('div');
  knob.className = 'wheel-knob';
  Object.assign(knob.style, { left: px(0) + 'px', top: cy + 'px' });
  wheel.append(glow, arc, knob);

  const maxW = W - (R - OFF) - M; // widest a row can be while the focused row's near edge sits R − OFF from the screen edge
  const ws = [];
  const left0 = [];
  const els = items.map((it, i) => {
    const el = document.createElement('div');
    el.className = 'wheel-item ' + (it.cls || '');
    el.dataset.i = String(i);
    el.setAttribute('role', 'option');
    el.style.height = rect.height + 'px';
    el.style.transformOrigin = side === 'left' ? '0 50%' : '100% 50%'; // shrink toward the arc, not the centre
    el.style.minWidth = Math.min(rect.width, maxW) + 'px';
    el.style.maxWidth = maxW + 'px';
    // (a `style` attr is appended — setAttribute('style') would wipe the sizing set above)
    if (it.attrs) Object.entries(it.attrs).forEach(([k, v]) => (k === 'style' ? (el.style.cssText += ';' + v) : el.setAttribute(k, v)));
    el.textContent = it.label;
    wheel.appendChild(el);
    const w = el.offsetWidth;
    ws.push(w);
    left0.push(Math.max(M, Math.min(W - M - w, pillCx - w / 2)));
    return el;
  });

  S = { anchor, hideEl, side, items, els, ws, left0, W, cy, pillCy, h: rect.height, sp: 0, n: items.length, offset: selected, selected, onPick, raf: 0, drag: null, closing: false, wheelT: 0, fromDrag: false };
  hideEl.style.opacity = '0';
  render();

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => {
    back.classList.add('open');
    wheel.classList.add('open');
    animateSpread(1, 340);
  });
}

function close(cancel = false) {
  if (!S || S.closing) return;
  S.closing = true;
  const sess = S;
  const finish = () => {
    const idx = cancel ? sess.selected : snapIndex(sess.offset, sess.n);
    if (cancel) sess.offset = sess.selected;
    sess.onPick(sess.items[idx], idx); // the pill behind updates now…
    back.classList.remove('open');
    wheel.classList.remove('open');
    animateSpread(0, 240, () => {
      // …and the rows fold back into it before it's shown again.
      sess.hideEl.style.opacity = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('keydown', onKey, true);
      if (S === sess) S = null;
    });
  };
  const r = Math.round(sess.offset);
  if (Math.abs(sess.offset - r) > 0.02 && !cancel) glide(r, finish);
  else finish();
}

// Make the pill's window `win` (pill + faded neighbours) open the wheel; the arc is centred on the `side` screen edge ('left' | 'right') at the pill's height. `getConfig()` → { items:[{label, cls, attrs}], selected }.
// `onPick(item, index)` runs when the wheel closes on a row.
export function bindWheelPill(win, pill, getConfig, onPick, side = 'left') {
  // Touch needs a short press-and-hold before a drag spins the wheel: a quick swipe over
  // the pill is the user scrolling the form, so it scrolls the page instead (the window is
  // touch-action:pan-y). Once the hold arms it, a touchmove preventDefault keeps the page
  // still and the drag drives the wheel. A plain tap still opens it; mouse needs no hold.
  const HOLD_MS = 220;
  let down = null;
  const launch = () => open(pill, getConfig(), onPick, win, side);
  const disarm = () => {
    if (down) clearTimeout(down.timer);
    win.classList.remove('armed');
  };
  win.addEventListener('pointerdown', (e) => {
    if (win.getAttribute('aria-disabled') === 'true') return;
    const touch = e.pointerType === 'touch';
    down = { x: e.clientX, y: e.clientY, opened: false, armed: !touch, scrolling: false, timer: 0 };
    if (touch) {
      const d = down;
      d.timer = setTimeout(() => {
        if (down !== d || d.scrolling) return;
        d.armed = true;
        win.classList.add('armed'); // the pill lifts: "now drag to spin"
        navigator.vibrate?.(8);
      }, HOLD_MS);
    }
  });
  win.addEventListener('pointermove', (e) => {
    if (!down || down.opened || down.scrolling) return;
    const dy = e.clientY - down.y;
    const dx = e.clientX - down.x;
    if (!down.armed) {
      // Moved before the hold finished → it's a page scroll; leave it to the browser.
      if (Math.hypot(dx, dy) > 8) {
        down.scrolling = true;
        disarm();
      }
      return;
    }
    if (Math.abs(dy) > 5 && Math.abs(dy) > Math.abs(dx)) {
      down.opened = true;
      disarm();
      launch();
      if (S) {
        S.fromDrag = true;
        beginDrag(down.y);
        moveDrag(e.clientY);
      }
    }
  });
  // Block the page scroll only once the hold has armed the wheel (or it's already open).
  win.addEventListener('touchmove', (e) => {
    if (down && (down.armed || down.opened) && e.cancelable) e.preventDefault();
  }, { passive: false });
  win.addEventListener('pointerup', (e) => {
    const d = down;
    disarm();
    down = null;
    if (!d || d.opened || d.scrolling) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 10) launch();
  });
  win.addEventListener('pointercancel', () => {
    disarm(); // the browser took the gesture over as a scroll
    down = null;
  });
  win.addEventListener('keydown', (e) => {
    if (['Enter', ' ', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      launch();
    }
  });
}

// Close an open wheel without picking (system Back). Returns whether one was open.
export function closeWheel(cancel = true) {
  if (!S || S.closing) return false;
  close(cancel);
  return true;
}
