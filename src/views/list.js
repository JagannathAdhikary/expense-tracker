// Shared date-grouped transaction list: the renderer plus the click handler used
// by both the home list (#tlist) and the category-detail list (#cvlist).

import { state, collapsed } from '../state.js';
import { fmt, friendlyDate, payBadge, catByName } from '../format.js';
import { effectiveTime, format12 } from '../spenttime.js';
import { persist } from '../storage.js';
import { pushRecord, syncOn } from '../features/sync.js';
import { icon } from '../icons.js';
import { confirmModal } from '../confirm.js';
import { enhanceSwipe } from './swipe.js';

// Render a list of rows grouped by date into a container element.
// "· 1:30 pm" — when it was spent (older entries: when they were last saved).
const timeTag = (r) => {
  const t = format12(effectiveTime(r.time, r.shared ? null : r.updated || r.id));
  return t ? `<div class="txn-tm">${t}</div>` : '';
};

export function renderDateGroups(rows, container) {
  const groups = [];
  const seen = {};
  rows.forEach((r) => {
    if (!seen[r.date]) {
      seen[r.date] = [];
      groups.push({ date: r.date, items: seen[r.date] });
    }
    seen[r.date].push(r);
  });
  container.innerHTML = '';
  groups.forEach((g) => {
    const isCollapsed = collapsed.has(g.date);
    // Day total mirrors the month total: pending "you owe" rows (negative, not yet
    // settled) don't reduce what you actually spent that day — exclude them.
    const groupTotal = g.items.reduce((s, r) => s + (r.pending ? 0 : r.amt), 0);
    const grp = document.createElement('div');
    grp.className = 'date-group';
    grp.dataset.date = g.date;

    const entriesHtml = g.items
      .map((r) => {
        const cat = catByName(r.cat);
        // Shared (group) rows are cloud-managed: no local edit/delete, badge instead.
        if (r.shared) {
          const b = r.badge || { label: r.pending ? 'pending' : 'settled', cls: r.pending ? 'shared-pending' : 'shared-done' };
          const badge = `<span class="pay-badge ${b.cls}">${b.label}</span>`;
          const amtCls = r.amt < 0 ? ' neg' : '';
          // Drop the minus sign on owed amounts — the red colour already signals it.
          const amtDisplay = fmt(Math.abs(r.amt));
          return `<div class="txn shared-txn group-open" data-group-id="${r.groupId}" data-exp-id="${r.groupExpId}" role="button" tabindex="0" title="Open in group">
        <div class="txn-ico" style="background:${cat.c}20">${cat.e}</div>
        <div class="txn-info">
          <div class="txn-desc">${r.desc || cat.n}</div>
          <div class="txn-meta">${r.meta || cat.n}${payBadge(r.pay)}</div>
        </div>
        <div class="txn-right">
          ${badge}
          <div class="txn-amt${amtCls}">${amtDisplay}</div>
          ${timeTag(r)}
        </div>
        <div class="txn-actions row-btns">
          ${r.canEdit ? `<button class="icon-btn gedit" data-gid="${r.groupExpId}" title="Edit group expense" aria-label="Edit">${icon.edit({ size: 16 })}</button>` : ''}
          ${r.canDelete ? `<button class="icon-btn gdel" data-gid="${r.groupExpId}" title="Delete group expense" aria-label="Delete">${icon.trash({ size: 16 })}</button>` : ''}
          ${r.editSplitId ? `<button class="icon-btn myedit" data-mysplit="${r.editSplitId}" title="Personalize (your label)" aria-label="Personalize">${icon.edit({ size: 16 })}</button>` : ''}
          ${r.settleId ? `<button class="icon-btn settle" data-settle="${r.settleId}" title="Mark my share done" aria-label="Settle">${icon.check({ size: 17 })}</button>` : ''}
        </div>
      </div>`;
        }
        return `<div class="txn" data-id="${r.id}">
        <div class="txn-ico" style="background:${cat.c}20">${cat.e}</div>
        <div class="txn-info">
          <div class="txn-desc">${r.desc || cat.n}</div>
          <div class="txn-meta">${cat.n}${payBadge(r.pay || 'UPI')}</div>
        </div>
        <div class="txn-right">
          <div class="txn-amt">${fmt(r.amt)}</div>
          ${timeTag(r)}
        </div>
        <div class="txn-actions row-btns">
          <button class="icon-btn edit" data-id="${r.id}" title="Edit" aria-label="Edit">${icon.edit({ size: 16 })}</button>
          <button class="icon-btn del" data-id="${r.id}" title="Delete" aria-label="Delete">${icon.trash({ size: 16 })}</button>
        </div>
      </div>`;
      })
      .join('');

    grp.innerHTML = `
      <div class="date-header">
        <div class="date-header-left">
          <span class="chevron${isCollapsed ? '' : ' open'}">▼</span>
          <span class="date-label">${friendlyDate(g.date)}</span>
          <span class="date-count">${g.items.length}</span>
        </div>
        <span class="date-total">${fmt(groupTotal)}</span>
      </div>
      <div class="date-entries${isCollapsed ? ' collapsed' : ''}">${entriesHtml}</div>`;
    container.appendChild(grp);
  });
  enhanceSwipe(container); // Edit / Delete slide out when a card is swiped
}

// Attach the shared delete / edit / collapse click handling to a list container.
// The render callbacks are passed in to avoid circular imports between views.
// onSettle (optional) handles the "mark my share done" ✓ button on shared rows.
export function attachListHandler(container, { onEdit, rerender, onSettle, onEditGroup, onDeleteGroup, onEditMySplit, onOpenGroup }) {
  container.addEventListener('click', async (e) => {
    const myedit = e.target.closest('.myedit');
    if (myedit) {
      if (onEditMySplit) onEditMySplit(myedit.dataset.mysplit);
      return;
    }
    const gdel = e.target.closest('.gdel');
    if (gdel) {
      if (onDeleteGroup) onDeleteGroup(gdel.dataset.gid);
      return;
    }
    const gedit = e.target.closest('.gedit');
    if (gedit) {
      if (onEditGroup) onEditGroup(gedit.dataset.gid);
      return;
    }
    const settle = e.target.closest('.settle');
    if (settle) {
      if (onSettle) onSettle(settle.dataset.settle);
      return;
    }
    // Tapping anywhere else on a group tile opens it in the group detail page,
    // focused on this expense. Checked after the action buttons so those win.
    const groupOpen = e.target.closest('.group-open');
    if (groupOpen) {
      if (onOpenGroup) onOpenGroup(groupOpen.dataset.groupId, groupOpen.dataset.expId);
      return;
    }
    const del = e.target.closest('.del');
    if (del) {
      if (!(await confirmModal('Delete this entry?', { title: 'Delete', confirmLabel: 'Delete', danger: true }))) return;
      const id = del.dataset.id;
      if (syncOn()) {
        // Soft-delete so the removal propagates to other devices via the cloud.
        const rec = state.recs.find((r) => r.id == id);
        if (rec) pushRecord({ ...rec, deleted: true, updated: Date.now() });
      }
      state.recs = state.recs.filter((r) => r.id != id);
      persist();
      rerender();
      return;
    }
    const edit = e.target.closest('.edit');
    if (edit) {
      onEdit(Number(edit.dataset.id));
      return;
    }
    const hdr = e.target.closest('.date-header');
    if (hdr) {
      const grp = hdr.closest('.date-group');
      const date = grp.dataset.date;
      const entries = grp.querySelector('.date-entries');
      const chevron = grp.querySelector('.chevron');
      if (collapsed.has(date)) {
        collapsed.delete(date);
        entries.classList.remove('collapsed');
        chevron.classList.add('open');
      } else {
        collapsed.add(date);
        entries.classList.add('collapsed');
        chevron.classList.remove('open');
      }
    }
  });
}
