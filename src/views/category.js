// Category-detail view: a single category's transactions for the current month.

import { spentTs } from '../spenttime.js';
import { state } from '../state.js';
import { MN } from '../constants.js';
import { fmt, filtered, catByName } from '../format.js';
import { $ } from '../dom.js';
import { renderDateGroups, attachListHandler } from './list.js';
import { render } from './home.js';
import { showEdit, openEditGroup, openEditMySplit } from './addEdit.js';
import { showGroupDetail, confirmAndSettleShare } from './groups.js';
import { sharedRowsForMonth, expenseHasPayment } from '../cloudrows.js';
import { deleteGroupExpense } from '../features/groups.js';
import { collapseOut } from '../motion.js';
import { toastError } from '../toast.js';
import { confirmModal } from '../confirm.js';
import { navTo, navBack } from '../nav.js';
import { renderForScreen } from './nav-render.js';

export function renderCategoryView() {
  const cat = catByName(state.filterCat);
  $('catview-title').textContent = cat.e + ' ' + cat.n;
  $('cvperiod').textContent = MN[state.cur.getMonth()] + ' ' + state.cur.getFullYear();
  const personal = filtered().filter((r) => r.cat === state.filterCat);
  const shared = sharedRowsForMonth(state.cur).filter((r) => r.cat === state.filterCat);
    const rowTs = (r) => (r.shared ? r.ts : spentTs(r.date, r.time, r.updated || r.id));
  const rows = [...personal, ...shared].sort((a, b) => new Date(b.date) - new Date(a.date) || rowTs(b) - rowTs(a));
  // Total: personal + non-pending shared (owed rows excluded until settled), matching home.
  const total = personal.reduce((s, r) => s + r.amt, 0) + shared.filter((r) => !r.pending).reduce((s, r) => s + r.amt, 0);
  $('cvtot').textContent = fmt(total);
  $('cvcnt').textContent = rows.length;
  const list = $('cvlist');
  if (!rows.length) {
    list.innerHTML = '<div class="empty"><span>🧾</span>No ' + cat.n + ' expenses this month.</div>';
    return;
  }
  renderDateGroups(rows, list);
}

export function showCategoryView(name) {
  state.filterCat = name;
  navTo('catview');
  renderCategoryView();
}

// Keep the home totals in sync too, matching the original shared handler.
function rerender() {
  render();
  if (state.filterCat) renderCategoryView();
}

export function initCategory() {
  attachListHandler($('cvlist'), {
    onEdit: showEdit,
    rerender,
    onSettle: async (splitId) => {
      if (await confirmAndSettleShare(splitId)) rerender();
    },
    onEditGroup: (gid) => openEditGroup(gid),
    onEditMySplit: (sid) => openEditMySplit(sid),
    onOpenGroup: (gid, expId) => showGroupDetail(gid, expId),
    onDeleteGroup: async (gid) => {
      if (expenseHasPayment(gid)) {
        toastError('This expense already has a settled share, so it can no longer be deleted.');
        return;
      }
      if (!(await confirmModal('This removes the expense for everyone in the group. It cannot be undone.', { title: 'Confirm delete', confirmLabel: 'Hold to delete', danger: true, hold: true }))) return;
      const row = $('cvlist').querySelector(`.txn[data-exp-id="${gid}"]`);
      await Promise.all([deleteGroupExpense(gid), collapseOut(row)]);
      rerender();
    },
  });
  $('catbackbtn').onclick = () => {
    // Return to wherever we came from (analytics, home, …). Clear the category
    // filter only if we're not going back to a screen that still shows it.
    const to = navBack();
    if (to !== 'catview') state.filterCat = null;
    renderForScreen(to);
  };
}
