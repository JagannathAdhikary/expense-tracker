// Shared behaviour of the sleek expense rows (home list, category view, group page):
//  - toggleRow(): tap a row → its details expand in place (grid-rows 0fr→1fr, see .txn-more in CSS);
//    only one row is open per list, and an open one stays open across re-renders of the same list.
//  - rowShow(): which optional bits sit under the description (category / payment / paid-by),
//    chosen in the Filter sheet and stored in PREFS.rowShow. Default: none — just icon, name, amount, time.

import { state } from '../state.js';
import { fmt } from '../format.js';
import { esc } from '../splitSearch.js';

export const rowShow = () => ({ cat: false, pay: false, who: false, ...(state.PREFS.rowShow || {}) });

export function toggleRow(row, open = !row.classList.contains('expandable-open')) {
  if (!row) return;
  if (open) {
    // accordion: fold any other open row in the same list first
    row.closest('.date-group')?.parentElement?.querySelectorAll('.expandable-open').forEach((r) => r !== row && setOpen(r, false));
  }
  setOpen(row, open);
}

function setOpen(row, open) {
  row.classList.toggle('expandable-open', open);
  row.setAttribute('aria-expanded', open ? 'true' : 'false');
}

// Enter / Space on a focused row toggles it (rows are role=button).
export function bindRowKeys(container) {
  container.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.target.closest('button, a, input')) return;
    const row = e.target.closest('.expandable');
    if (!row || e.target !== row) return;
    e.preventDefault();
    toggleRow(row);
  });
}

// A list gets rebuilt on every data refresh; remember which rows were open and open them again.
const keyOf = (r) => r.dataset.expId || r.dataset.id;
export const openKeys = (container) => [...container.querySelectorAll('.txn.expandable-open')].map(keyOf);
export function restoreOpen(container, keys) {
  if (!keys.length) return;
  container.querySelectorAll('.txn[data-id], .txn[data-exp-id]').forEach((r) => keys.includes(keyOf(r)) && setOpen(r, true));
}

// Which of the two kinds of group money a row is, as a small arrow before the time (no words — the
// colour + arrow say it, the title/aria-label carry it for screen readers): ↗ you paid (others owe you),
// ↙ you owe, ✓ settled. '' for rows that aren't one of those.
const ROLE = { paid: ['paid', 'You paid'], owe: ['owe', 'You owe'], settled: ['settled', 'Settled'] };
export function roleTag(role) {
  const r = ROLE[role];
  return r ? `<span class="who-tag ${r[0]}" role="img" aria-label="${r[1]}" title="${r[1]}"></span>` : '';
}

// The details of a group expense, as people rather than a table: who paid the bill, then who owes
// them what (each with a pending / settled state). `av(uid)` returns that member's avatar markup.
//   payer:  { id, name }   total: the whole bill   shares: [{ uid, name, amt, done, sub }]
// `addedBy` (optional): who logged it when that wasn't the payer — shown under the payer.
export function morePeople({ av, payer, total, shares, addedBy = null }) {
  const line = (uid, name, sub, amt, st) =>
    `<div class="more-p">${av(uid)}<span class="more-pn">${esc(name)}<small>${sub}</small></span><span class="more-pa">${fmt(amt)}</span>` +
    `<span class="more-ps ${st}">${st === 'done' ? 'Settled' : st ? 'Pending' : ''}</span></div>`;
  const paidSub = addedBy ? `paid the bill · added by ${esc(addedBy)}` : 'paid the bill';
  return `<div class="more-people">${line(payer.id, payer.name, paidSub, total, '')}${shares
    .map((x) => line(x.uid, x.name, x.sub, x.amt, x.done ? 'done' : x.you ? 'owe' : 'pending'))
    .join('')}</div>`;
}

// A muted one-line summary above the people / actions: "🍽️ Food · UPI".
export const moreTop = (...parts) => {
  const p = parts.filter(Boolean);
  return p.length ? `<div class="more-top">${p.map((x) => `<span>${x}</span>`).join('')}</div>` : '';
};

// Long-press on a row: runs onLong(row) after ~450ms of holding still, and swallows the click
// that follows so the row's normal tap action doesn't also fire.
export function bindLongPress(container, onLong, ms = 450) {
  let t = 0;
  let start = null;
  let swallow = false;
  const cancel = () => {
    clearTimeout(t);
    start = null;
  };
  container.addEventListener('pointerdown', (e) => {
    swallow = false;
    const row = e.target.closest('.txn');
    if (!row || e.target.closest('button, a, input, .txn-more') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    start = { x: e.clientX, y: e.clientY };
    clearTimeout(t);
    t = setTimeout(() => {
      start = null;
      swallow = true;
      navigator.vibrate?.(8);
      onLong(row);
    }, ms);
  });
  container.addEventListener('pointermove', (e) => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) cancel();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => container.addEventListener(n, cancel));
  window.addEventListener('scroll', cancel, { passive: true });
  container.addEventListener('click', (e) => {
    if (!swallow) return;
    swallow = false;
    e.stopPropagation();
    e.preventDefault();
  }, true);
  // The browser's own long-press menu / text selection would fight this.
  container.addEventListener('contextmenu', (e) => e.target.closest('.txn') && e.preventDefault());
}
