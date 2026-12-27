// Swipe-to-reveal actions on expense cards. Swipe a card sideways (either way) and its Edit /
// Delete buttons slide into view behind it; swipe back, tap the card or scroll to close.
//
// Call enhanceSwipe(container) after (re)rendering a list: it moves each card's edit/delete
// buttons into a tray behind the card (their classes + data-* stay, so the list's existing
// delegated click handlers keep working) and, once per container, binds the gesture handling.
// Vertical scrolling is untouched (touch-action:pan-y). To remove: delete this file, its two
// enhanceSwipe() calls (views/list.js, views/groups.js) and the `.swipe-*` CSS.

const ACTIONS = '.txn-actions .icon-btn, .ge-btns .icon-btn';
const SLOP = 8;
const bound = new WeakSet();
let openRow = null; // the .swipe-row currently open

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const labelOf = (b) => (b.matches('.settle') ? 'Settle' : b.matches('.edit,.gedit,.myedit') ? 'Edit' : 'Delete');

function build(card) {
  if (card.parentElement?.classList.contains('swipe-row')) return;
  // Settle (the green ✓ that marks your share paid) goes first, so it's the one nearest the top / the card.
  const btns = [...card.querySelectorAll(ACTIONS)].sort((a, b) => b.matches('.settle') - a.matches('.settle'));
  if (!btns.length) return;
  const row = document.createElement('div');
  row.className = 'swipe-row';
  const tray = document.createElement('div');
  tray.className = 'swipe-tray';
  tray.dataset.n = String(btns.length);
  btns.forEach((b) => {
    b.classList.add('swipe-act');
    b.setAttribute('aria-label', labelOf(b));
    tray.append(b);
  });
  card.querySelectorAll('.txn-actions, .ge-btns').forEach((w) => !w.children.length && w.remove());
  card.classList.add('swipeable');
  card.replaceWith(row);
  row.append(tray, card);
}

function setX(row, x, animate) {
  const card = row.querySelector('.swipeable');
  card.style.transition = animate ? 'transform .26s cubic-bezier(.2,.8,.2,1)' : 'none';
  card.style.transform = x ? `translateX(${x}px)` : '';
}

export function closeSwipe(row = openRow, animate = true) {
  if (!row) return;
  row.classList.remove('open', 'dragging');
  setX(row, 0, animate && !reduced());
  setTimeout(() => !row.classList.contains('open') && !row.classList.contains('dragging') && row.classList.remove('reveal'), 280);
  if (openRow === row) openRow = null;
}

const trayW = (row) => row.querySelector('.swipe-tray').offsetWidth;

export function enhanceSwipe(container) {
  if (!container) return;
  openRow = null;
  container.querySelectorAll('.txn').forEach(build);
  hintOnce(container);
  if (bound.has(container)) return;
  bound.add(container);

  let g = null; // current gesture
  let swallowClick = false;

  container.addEventListener('pointerdown', (e) => {
    swallowClick = false; // (a drag ends with no click, so the flag can be left over)
    const card = e.target.closest('.swipeable');
    if (!card || e.target.closest('.swipe-act, .settle, .ge-settle-btn, .txn-more, a, input')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const row = card.parentElement;
    if (openRow && openRow !== row) closeSwipe();
    const isOpen = row.classList.contains('open');
    const dir = isOpen ? Number(row.dataset.dir) : 0;
    g = { row, card, x0: e.clientX, y0: e.clientY, t0: performance.now(), dir, isOpen, W: isOpen ? trayW(row) : 0, on: false, id: e.pointerId, s: 0 };
  });

  container.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (!g.on) {
      if (Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(dx)) { g = null; return; } // it's a scroll
      if (Math.abs(dx) <= SLOP) return;
      g.on = true;
      if (!g.dir) g.dir = dx < 0 ? -1 : 1; // swipe left → tray on the right; swipe right → tray on the left
      g.row.dataset.dir = String(g.dir);
      g.W = trayW(g.row);
      g.row.classList.add('reveal', 'dragging');
      try { g.card.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    const base = g.isOpen ? g.dir * g.W : 0;
    let s = g.dir * (base + dx); // distance opened, along the swipe direction
    if (s < 0) s = 0;
    if (s > g.W) s = g.W + (s - g.W) * 0.25; // rubber past the end
    g.s = s;
    setX(g.row, g.dir * s, false);
  });

  const end = (e) => {
    if (!g || e.pointerId !== g.id) return;
    const cur = g;
    g = null;
    if (!cur.on) {
      // A plain tap on an open card just closes it (and doesn't open the expense behind it).
      if (cur.isOpen) { swallowClick = true; closeSwipe(cur.row); }
      return;
    }
    swallowClick = true;
    cur.row.classList.remove('dragging');
    const v = ((e.clientX - cur.x0) / Math.max(1, performance.now() - cur.t0)) * cur.dir; // px/ms toward opening
    const open = v > 0.45 || (v > -0.45 && cur.s > cur.W * 0.4);
    if (open) {
      cur.row.classList.add('open');
      setX(cur.row, cur.dir * cur.W, !reduced());
      openRow = cur.row;
    } else closeSwipe(cur.row);
  };
  container.addEventListener('pointerup', end);
  container.addEventListener('pointercancel', end);

  // The click that follows a swipe / closing tap must not open the card.
  container.addEventListener('click', (e) => {
    if (swallowClick) {
      swallowClick = false;
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (e.target.closest('.swipe-act')) setTimeout(() => closeSwipe(), 0);
  }, true);

  // Keyboard: ← / → on a focused card reveals its actions, Esc closes.
  container.addEventListener('keydown', (e) => {
    const card = e.target.closest?.('.swipeable');
    if (!card || e.target !== card) return;
    const row = card.parentElement;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      row.dataset.dir = e.key === 'ArrowLeft' ? '-1' : '1';
      row.classList.add('reveal', 'open');
      setX(row, Number(row.dataset.dir) * trayW(row), !reduced());
      openRow = row;
    } else if (e.key === 'Escape') closeSwipe(row);
  });
}

// Any tap elsewhere / any scroll closes the open card.
let globalBound = false;
export function initSwipe() {
  if (globalBound) return;
  globalBound = true;
  document.addEventListener('pointerdown', (e) => {
    if (openRow && !openRow.contains(e.target)) closeSwipe();
  }, true);
  let y = window.scrollY;
  window.addEventListener('scroll', () => {
    if (openRow && Math.abs(window.scrollY - y) > 12) closeSwipe();
    y = window.scrollY;
  }, { passive: true });
}

// A nudge so the gesture is always discoverable: whenever a list shows, its first card peeks sideways
// and settles back. Re-renders restart the timer (the list is rebuilt a few times at boot), and a
// 6s throttle stops it from repeating on quick successive renders (e.g. flipping months).
let hintTimer = 0;
let lastHint = -Infinity;
function hintOnce(container) {
  if (reduced()) return;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => {
    const row = container.querySelector('.swipe-row');
    if (!row || !row.offsetParent || row.classList.contains('open') || openRow) return; // not visible / user is busy
    if (performance.now() - lastHint < 6000) return;
    lastHint = performance.now();
    const card = row.querySelector('.swipeable');
    row.dataset.dir = '-1';
    row.classList.add('reveal');
    card.style.transition = 'transform .4s cubic-bezier(.2,.8,.2,1)';
    card.style.transform = `translateX(-${trayW(row)}px)`;
    setTimeout(() => {
      if (row.classList.contains('open') || row.classList.contains('dragging')) return;
      card.style.transform = '';
      setTimeout(() => !row.classList.contains('open') && row.classList.remove('reveal'), 420);
    }, 900);
  }, 1200);
}
