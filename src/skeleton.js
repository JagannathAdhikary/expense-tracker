// Skeleton ("shimmer") placeholders shown while the app is genuinely waiting on the cloud:
// a saved session is being restored and the first groups / shared-expense load is in flight.
// DOM-free: each helper returns an HTML string for a view to drop into a fixed node. Blocks
// carry `.skel` (the sweeping highlight lives in styles.css) and the wrapper is aria-hidden —
// screen readers shouldn't read grey boxes. Shapes mirror the real rows they stand in for so
// the swap to real content doesn't shift the layout.

const bar = (w, h = 12, extra = '') => `<span class="skel ${extra}" style="width:${w};height:${h}px"></span>`;

// One transaction-style row: round icon, two text lines, amount on the right.
const txnRow = (i) => {
  const lines = [['58%', '38%'], ['46%', '30%'], ['64%', '42%']][i % 3];
  return `<div class="skel-card skel-txn">
    <span class="skel skel-circle" style="width:44px;height:44px"></span>
    <span class="skel-col">${bar(lines[0], 14)}${bar(lines[1], 10)}</span>
    ${bar('54px', 16, 'skel-amt')}
  </div>`;
};

// Home list: two day-groups (a date header + rows each).
export function skelHomeList() {
  const day = (rows, off) =>
    `<div class="skel-day">${bar('118px', 14)}${bar('58px', 14)}</div>${Array.from({ length: rows }, (_, i) => txnRow(i + off)).join('')}`;
  return `<div class="skel-wrap" aria-hidden="true">${day(3, 0)}${day(2, 1)}</div>`;
}

// Group-detail expense list (same rows, a single day header).
export function skelExpenseList() {
  return `<div class="skel-wrap" aria-hidden="true"><div class="skel-day">${bar('118px', 14)}${bar('58px', 14)}</div>${[0, 1, 2].map(txnRow).join('')}</div>`;
}

// The group tiles strip in the Groups popover.
export function skelGroupTiles(n = 3) {
  const tile = `<div class="skel-tile">${bar('64px', 64, 'skel-sq')}${bar('52px', 11)}</div>`;
  return `<div class="skel-wrap skel-tiles" aria-hidden="true">${tile.repeat(n)}</div>`;
}

// Chat bubbles: alternating sides, varied widths.
export function skelChat() {
  const rows = [['theirs', '58%'], ['theirs', '42%'], ['mine', '50%'], ['theirs', '66%'], ['mine', '36%'], ['mine', '56%']];
  return `<div class="skel-wrap skel-chat" aria-hidden="true">${rows
    .map(([side, w]) => `<div class="skel-bub ${side}">${bar(w, 38, 'skel-bubble')}</div>`)
    .join('')}</div>`;
}
