// Shared date-grouped transaction list: the renderer plus the click handler used
// by both the home list (#tlist) and the category-detail list (#cvlist).

import { state, collapsed } from '../state.js';
import { memberAvatar } from './groups.js';
import { fmt, friendlyDate, payBadge, catByName } from '../format.js';
import { effectiveTime, format12 } from '../spenttime.js';
import { persist } from '../storage.js';
import { pushRecord, syncOn } from '../features/sync.js';
import { icon } from '../icons.js';
import { confirmModal } from '../confirm.js';
import { enhanceSwipe } from './swipe.js';
import { esc } from '../splitSearch.js';
import { collapseOut } from '../motion.js';
import { toggleRow, rowShow, bindRowKeys, bindLongPress, roleTag, morePeople, moreTop, openKeys, restoreOpen } from './rowMore.js';

// Render a list of rows grouped by date into a container element.
// "· 1:30 pm" — when it was spent (older entries: when they were last saved).
const timeTag = (r) => {
  const t = format12(effectiveTime(r.time, r.shared ? null : r.updated || r.id));
  const tag = r.shared ? roleTag(r.role) : '';
  return t || tag ? `<div class="txn-tm">${tag}${t || ''}</div>` : '';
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
  const wasOpen = openKeys(container);
  container.innerHTML = '';
  groups.forEach((g, gi) => {
    const isCollapsed = collapsed.has(g.date);
    // Day total mirrors the month total: pending "you owe" rows (negative, not yet
    // settled) don't reduce what you actually spent that day — exclude them.
    const groupTotal = g.items.reduce((s, r) => s + (r.pending ? 0 : r.amt), 0);
    const grp = document.createElement('div');
    grp.className = 'date-group';
    grp.dataset.date = g.date;
    grp.style.setProperty('--i', Math.min(gi, 8)); // entrance stagger order

    const show = rowShow();
    const entriesHtml = g.items
      .map((r) => {
        const cat = catByName(r.cat);
        // Shared (group) rows are cloud-managed: tapping one opens it in its group (where it expands).
        if (r.shared) {
          // Row tone = what you have to do: red you owe · amber waiting on others · none when nothing is pending.
          const dot = r.role === 'owe' ? 'owe' : r.role === 'paid' ? (r.badge?.cls === 'shared-pending' ? 'wait' : '') : '';
          const amtCls = r.amt < 0 ? ' neg' : '';
          // Drop the minus sign on owed amounts — the red colour already signals it.
          const amtDisplay = fmt(Math.abs(r.amt));
          const sub = show.who ? r.meta || '' : '';
          const grp = state.groups.find((x) => x.id === r.groupId);
          const people = grp && r.payerId
            ? morePeople({
                av: (uid) => memberAvatar(grp, uid, 'more-av'),
                payer: { id: r.payerId, name: r.payerName },
                addedBy: r.addedBy,
                total: r.total,
                shares: r.shares.map((x) => ({ ...x, you: x.uid === state.user?.id, sub: x.uid === state.user?.id ? 'you owe' : 'owes you' })),
              })
            : '';
          const more = `<div class="txn-more"><div class="txn-more-in">
          ${moreTop(`${cat.e} ${esc(cat.n)}`, esc(r.meta || ''))}
          ${people}
          ${r.settleId ? `<button class="ge-settle-btn" data-settle="${r.settleId}">Settle your share ${fmt(Math.abs(r.amt))}</button>` : ''}
          <div class="more-acts"><button class="more-btn open" data-open-group aria-label="Open group" title="Open group">${icon.arrowRight({ size: 18 })}</button>${r.canEdit ? `<button class="more-btn gedit" data-gid="${r.groupExpId}" aria-label="Edit" title="Edit">${icon.edit({ size: 18 })}</button>` : ''}${r.canDelete ? `<button class="more-btn danger gdel" data-gid="${r.groupExpId}" aria-label="Delete" title="Delete">${icon.trash({ size: 18 })}</button>` : ''}</div>
        </div></div>`;
          return `<div class="txn shared-txn group-open${dot ? ' tone-' + dot : ''}" data-group-id="${r.groupId}" data-exp-id="${r.groupExpId}" role="button" tabindex="0" title="Open in group">
        <div class="txn-ico" style="background:${cat.c}20">${cat.e}</div>
        <div class="txn-info">
          <div class="txn-desc">${esc(r.desc || cat.n)}</div>
          ${sub ? `<div class="txn-meta">${esc(sub)}</div>` : ''}
        </div>
        <div class="txn-right">
          <div class="txn-amt${amtCls}">${amtDisplay}</div>
          ${timeTag(r)}
        </div>
        <div class="txn-actions row-btns">
          ${r.canEdit ? `<button class="icon-btn gedit" data-gid="${r.groupExpId}" title="Edit group expense" aria-label="Edit">${icon.edit({ size: 16 })}</button>` : ''}
          ${r.canDelete ? `<button class="icon-btn gdel" data-gid="${r.groupExpId}" title="Delete group expense" aria-label="Delete">${icon.trash({ size: 16 })}</button>` : ''}
          ${r.editSplitId ? `<button class="icon-btn myedit" data-mysplit="${r.editSplitId}" title="Personalize (your label)" aria-label="Personalize">${icon.edit({ size: 16 })}</button>` : ''}
          ${r.settleId ? `<button class="icon-btn settle" data-settle="${r.settleId}" title="Mark my share done" aria-label="Settle">${icon.check({ size: 17 })}</button>` : ''}
        </div>
        ${more}
      </div>`;
        }
        const pay = r.pay || 'UPI';
        const sub = [show.cat ? cat.n : '', show.pay ? pay : ''].filter(Boolean).join(' · ');
        return `<div class="txn expandable" data-id="${r.id}" role="button" tabindex="0" aria-expanded="false">
        <div class="txn-ico" style="background:${cat.c}20">${cat.e}</div>
        <div class="txn-info">
          <div class="txn-desc">${esc(r.desc || cat.n)}</div>
          ${sub ? `<div class="txn-meta">${esc(sub)}</div>` : ''}
        </div>
        <div class="txn-right">
          <div class="txn-amt">${fmt(r.amt)}</div>
          ${timeTag(r)}
        </div>
        <div class="txn-actions row-btns">
          <button class="icon-btn edit" data-id="${r.id}" title="Edit" aria-label="Edit">${icon.edit({ size: 16 })}</button>
          <button class="icon-btn del" data-id="${r.id}" title="Delete" aria-label="Delete">${icon.trash({ size: 16 })}</button>
        </div>
        <div class="txn-more"><div class="txn-more-in">
          ${moreTop(`${cat.e} ${esc(cat.n)}`, esc(pay))}
          <div class="more-acts">
            <button class="more-btn edit" data-id="${r.id}" aria-label="Edit" title="Edit">${icon.edit({ size: 18 })}</button>
            <button class="more-btn danger del" data-id="${r.id}" aria-label="Delete" title="Delete">${icon.trash({ size: 18 })}</button>
          </div>
        </div></div>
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
  restoreOpen(container, wasOpen);
  enhanceSwipe(container); // Edit / Delete slide out when a card is swiped
}

// Attach the shared delete / edit / collapse click handling to a list container.
// The render callbacks are passed in to avoid circular imports between views.
// onSettle (optional) handles the "mark my share done" ✓ button on shared rows.
export function attachListHandler(container, { onEdit, rerender, onSettle, onEditGroup, onDeleteGroup, onEditMySplit, onOpenGroup }) {
  bindRowKeys(container);
  // Long-press opens a row's details in place — personal and group rows alike (a plain tap on a group row goes to its group).
  bindLongPress(container, (row) => toggleRow(row));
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
    const settle = e.target.closest('[data-settle]');
    if (settle) {
      if (onSettle) onSettle(settle.dataset.settle);
      return;
    }
    // Tapping anywhere else on a group tile opens it in the group detail page,
    // focused on this expense. Checked after the action buttons so those win.
    const groupOpen = e.target.closest('.group-open');
    if (groupOpen && e.target.closest('.txn-more') && !e.target.closest('[data-open-group]')) return; // just reading the details
    if (groupOpen) {
      if (onOpenGroup) onOpenGroup(groupOpen.dataset.groupId, groupOpen.dataset.expId);
      return;
    }
    const del = e.target.closest('.del');
    if (del) {
      if (!(await confirmModal('This entry will be removed.', { title: 'Confirm delete', confirmLabel: 'Hold to delete', danger: true, hold: true }))) return;
      const id = del.dataset.id;
      await collapseOut(del.closest('.txn')); // fold the row away, then drop it from the data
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
    // Tapping a personal row expands its details in place.
    const row = e.target.closest('.expandable');
    if (row && !e.target.closest('.txn-more')) {
      toggleRow(row);
      return;
    }
    const hdr = e.target.closest('.date-header');
    if (hdr) {
      const grp = hdr.closest('.date-group');
      const date = grp.dataset.date;
      const entries = grp.querySelector('.date-entries');
      const chevron = grp.querySelector('.chevron');
      entries.classList.add('anim'); // animate this user-driven fold (not fresh renders)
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
