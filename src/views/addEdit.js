// Add / edit expense screen: category & payment chips, form population, and save.

import { state } from '../state.js';
import { BUILTIN_PAYS } from '../constants.js';
import { isoDay, initialCat, initialPay, fmt, friendlyDate } from '../format.js';
import { persist } from '../storage.js';
import { $ } from '../dom.js';
import { setBusy } from '../motion.js';
import { openCatModal } from '../features/categories.js';
import { openPayModal } from '../features/payments.js';
import { cloudEnabled } from '../supabase.js';
import { computeSplits } from '../split.js';
import { resolvePayer, loggedBy, canManageExpense } from '../payer.js';
import { saveGroupExpense, editGroupExpense, updateMySplitMeta, updateGroupExpenseMeta, isGroupRetired, myFriends, findUserByPhone, findOrCreateDirectSplit } from '../features/groups.js';
import { groupCoverBg } from './groups.js';
import { matchFriends } from '../friends.js';
import { splitParts, summarizeSplit } from '../splitSummary.js';
import { hhmm, normalizeTime, effectiveTime, format12 } from '../spenttime.js';
import { esc, highlight, topMatch, completionFor, sharedGroupNames } from '../splitSearch.js';
import { pushRecord, syncOn } from '../features/sync.js';
import { expenseHasPayment } from '../cloudrows.js';
import { toastError, toastSuccess } from '../toast.js';
import { navTo, navBack } from '../nav.js';
import { renderForScreen } from './nav-render.js';
import { readAmount, initAmountCalc, onAmountChange } from './amountCalc.js';
import { bindWheelPill } from './wheelPicker.js';

// The screen has no visible title (the Save button says what it does); the h1 stays for screen readers.
// The button reads "Add spend ₹250" / "Update ₹250" and follows the amount as you type.
let formTitle = 'Add expense';
function setFormTitle(t) {
  formTitle = t;
  $('form-title').textContent = t;
  renderSaveLabel();
}
function renderSaveLabel() {
  const btn = $('savebtn');
  if (!btn || btn.disabled) return; // mid-save shows "Saving…"
  if (/^Personalize/.test(formTitle)) {
    btn.textContent = 'Save';
    return;
  }
  const amt = readAmount();
  const verb = /^Edit/.test(formTitle) ? 'Update' : 'Add spend';
  btn.textContent = amt > 0 ? `${verb} ${amt % 1 === 0 ? '₹' + amt.toLocaleString('en-IN') : fmt(amt)}` : verb;
}

// Category / Payment are shown as a single pill each (the selection); tapping or dragging
// it opens the cycle wheel (wheelPicker.js) of every option. These keep the pills in sync.
export function renderCatChips() {
  const c = state.CATS.find((x) => x.n === state.selCat);
  $('catPill').textContent = c ? `${c.e} ${c.n}` : state.selCat || '';
  $('catPill').style.setProperty('--cc', c?.c || '#808B96'); // the pill echoes the category's own colour, like the payment pill does
  renderPeek('cat', catWheelConfig());
}

export function renderPayChips() {
  const p = state.PAYS.find((x) => x.n === state.selPay);
  const pill = $('payPill');
  pill.textContent = p ? `${p.e || '💰'} ${p.n}` : state.selPay || '';
  pill.dataset.pay = state.selPay || '';
  pill.classList.toggle('pay-custom', !BUILTIN_PAYS.includes(state.selPay));
  renderPeek('pay', payWheelConfig());
}

export function setPayChip(pay) {
  state.selPay = pay;
  renderPayChips();
}

// The faded halves of the previous / next option peeking above and below the selected pill
// (a hint that it scrolls). They follow the wheel's cyclic order over the real options.
function renderPeek(prefix, cfg) {
  // Only real options peek in (the wheel's trailing "＋ New" action never does).
  const items = cfg.items.filter((it) => it.key !== '__new');
  const selected = Math.min(cfg.selected, items.length - 1);
  const n = items.length;
  [['Prev', (selected - 1 + n) % n], ['Next', (selected + 1) % n]].forEach(([which, idx]) => {
    const el = $(prefix + which);
    const it = items[idx];
    el.className = 'pick-ghost ' + (it.cls || '') + (which === 'Prev' ? ' g-prev' : ' g-next');
    el.textContent = n > 1 ? it.label : '';
    if (it.attrs?.['data-pay']) el.dataset.pay = it.attrs['data-pay'];
    else delete el.dataset.pay;
    if (it.attrs?.style) el.setAttribute('style', it.attrs.style);
    else el.removeAttribute('style');
  });
}

function catWheelConfig() {
  const items = state.CATS.map((c) => ({ key: c.n, label: `${c.e} ${c.n}`, cls: 'chip cat', attrs: { style: `--cc:${c.c || '#808B96'}` } }));
  items.push({ key: '__new', label: '＋ New', cls: 'chip add-chip' });
  return { items, selected: Math.max(0, state.CATS.findIndex((c) => c.n === state.selCat)) };
}

function payWheelConfig() {
  const items = state.PAYS.map((p) => ({
    key: p.n,
    label: `${p.e || '💰'} ${p.n}`,
    cls: 'pay-chip' + (BUILTIN_PAYS.includes(p.n) ? '' : ' pay-custom'),
    attrs: { 'data-pay': p.n },
  }));
  items.push({ key: '__new', label: '＋ New', cls: 'pay-chip add-chip' });
  return { items, selected: Math.max(0, state.PAYS.findIndex((p) => p.n === state.selPay)) };
}

// After a save that returns to the home list, arrange for that entry to be scrolled
// into view and flashed. If the entry is dated outside the month currently on screen
// (e.g. a back-dated expense), switch state.cur to its month first so it's in the
// rendered list. The actual scroll/flash is consumed by home.js render() once the
// row exists in the DOM (which, for shared rows, may be after a background reload).
function focusHomeOnRecord(dateStr, { recId = null, expId = null }) {
  const d = new Date(dateStr + 'T00:00:00');
  if (!isNaN(d) && (d.getMonth() !== state.cur.getMonth() || d.getFullYear() !== state.cur.getFullYear())) {
    const m = new Date(d);
    m.setDate(1);
    state.cur = m;
  }
  if (recId != null) state.focusRecId = recId;
  if (expId != null) state.focusHomeExpId = expId;
}

// ---- Split-with UI --------------------------------------------------------

// The members participating in the split, as {id,name,avatar} objects:
// - a chosen group -> its members;
// - loose friends -> the current user + the chosen friends;
// - nobody -> [] (personal expense).
function splitMembers() {
  if (state.selGroup) {
    const g = state.groups.find((x) => x.id === state.selGroup);
    return g ? g.members : [];
  }
  const friends = [...(state.splitFriends?.values() || [])];
  if (!friends.length) return [];
  const me = { id: state.user?.id, name: 'You', avatar: state.user?.avatar || null };
  return [me, ...friends];
}

// Members who actually take a share. In Equal mode, unchecked members are excluded
// (possibly leaving an empty list — the caller must validate before saving); other
// modes include everyone (a 0 weight already yields a 0 share).
function activeSplitMembers() {
  const all = splitMembers();
  if (state.selSplitMode !== 'equal') return all;
  const ex = state.splitExclude || new Set();
  return all.filter((m) => !ex.has(m.id));
}

// Who paid: the chosen member while they're still in the split, else the current user.
function effectivePayer() {
  return resolvePayer(state.splitPayer, splitMembers().map((m) => m.id), state.user?.id);
}

// "Paid by" — a row of the split's members; the selected one paid the bill. Defaults to you.
// Locked (shown read-only) when editing an expense whose payer you may not change.
function renderPaidBy() {
  const el = $('splitPaidBy');
  const members = splitMembers();
  if (!members.length) {
    el.innerHTML = '';
    return;
  }
  const payer = effectivePayer();
  const locked = !!state.payerLocked;
  const me = state.user?.id;
  const chip = (m) => {
    const on = m.id === payer;
    const name = m.id === me ? 'You' : String(m.name || 'Member').split(' ')[0];
    return `<button type="button" class="paid-chip${on ? ' on' : ''}" data-payer="${m.id}" role="radio" aria-checked="${on}"${locked ? ' disabled' : ''}>${avatarDot(m)}<span>${esc(name)}</span></button>`;
  };
  // Locked: only the payer is shown — there's nothing to choose.
  const list = locked ? members.filter((m) => m.id === payer) : members;
  el.innerHTML = `<div class="paid-by-lbl">Paid by</div><div class="paid-by-row" role="radiogroup" aria-label="Paid by">${list.map(chip).join('')}</div>`;
}

let splitSearchSeq = 0;

// The "Split with" control: static line when locked in a group, else a search box
// (groups + friends) with the current selection shown as removable chips.
export function renderGroupChips() {
  const field = $('groupField');
  if (!cloudEnabled() || !state.user || state.groups.length === 0) {
    field.style.display = 'none';
    return;
  }
  field.style.display = 'block';

  // Adding from a group's detail page: locked to that group — the dialog shows no picker, only the split options.
  if (state.groupPickLocked && state.selGroup) {
    $('splitPicker').style.display = 'none';
    renderSplitConfig();
    return;
  }
  $('splitPicker').style.display = '';
  // A group is a single, exclusive choice — once picked, hide the search input +
  // results entirely (no friends can be added). Removing the group chip brings it back.
  const groupChosen = !!state.selGroup;
  $('splitSearchWrap').style.display = groupChosen ? 'none' : '';
  if (groupChosen) $('splitResults').innerHTML = '';
  renderSplitSelected();
  if (!groupChosen) renderSplitResults();
  renderSplitConfig();
}

const SPLIT_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';

// The one-line "Split with" row on the form (the picker + options live in the dialog).
function renderSplitSummary() {
  const g = state.selGroup ? state.groups.find((x) => x.id === state.selGroup) : null;
  const friends = [...(state.splitFriends?.values() || [])];
  const total = splitMembers().length;
  const opts = {
    groupName: state.selGroup ? g?.name || 'Group' : null,
    friendNames: friends.map((f) => f.name),
    count: activeSplitMembers().length,
    total,
    mode: state.selSplitMode,
    payerName: (() => {
      const pid = effectivePayer();
      if (!total || pid === state.user?.id) return null;
      return String(splitMembers().find((m) => m.id === pid)?.name || 'Member').split(' ')[0];
    })(),
  };
  const { title, meta } = splitParts(opts);
  $('splitSumText').textContent = title;
  $('splitSumMeta').textContent = meta;
  $('splitSum').setAttribute('aria-label', 'Split with: ' + summarizeSplit(opts));
  const ico = $('splitSumIco');
  if (g) ico.innerHTML = `<span class="split-group-ico" style="${groupCoverBg(g)}"></span>`;
  else if (friends.length) ico.innerHTML = friends.slice(0, 3).map((f) => avatarDot(f)).join('');
  else ico.innerHTML = SPLIT_ICON;
  $('splitSum').classList.toggle('has', !!total);
}

// ---- Split dialog: the summary row morphs into a blurred-backdrop card holding the picker + options ----
const dlgOpen = () => $('splitDlg').classList.contains('open');
let dlgBusy = false;
const EASE = 'cubic-bezier(.22,.8,.24,1)';
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Play the card between "exactly the row" and "full dialog": the (already laid-out) card is slid so
// its centre sits on the row's centre and clipped down to the row's size, then eased to its real
// place and shape — nothing is scaled, so text never distorts. `reverse` plays it back into the row.
function morph(reverse) {
  const row = $('splitSum').getBoundingClientRect();
  const card = $('splitDlgCard').getBoundingClientRect();
  const dx = row.left + row.width / 2 - (card.left + card.width / 2);
  const dy = row.top + row.height / 2 - (card.top + card.height / 2);
  const ix = Math.max(0, (card.width - row.width) / 2);
  const iy = Math.max(0, (card.height - row.height) / 2);
  const opts = { duration: reverse ? 260 : 380, easing: EASE, direction: reverse ? 'reverse' : 'normal' };
  const a = $('splitDlgCard').animate(
    [
      { transform: `translate(${dx}px,${dy}px)`, opacity: 0 },
      { opacity: 1, offset: 0.3 },
      { transform: 'none', opacity: 1 },
    ],
    opts,
  );
  $('splitDlgInner').animate(
    [{ clipPath: `inset(${iy}px ${ix}px round 14px)` }, { clipPath: 'inset(0px 0px round 24px)' }],
    opts,
  );
  // The contents arrive a beat later, once the card has grown past the row's size.
  $('splitDlgInner').querySelectorAll('.split-dlg-body, .split-dlg-done').forEach((el) =>
    el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], opts),
  );
  $('splitDlgBack').animate([{ opacity: 0 }, { opacity: 1 }], { duration: opts.duration, direction: opts.direction, easing: 'ease' });
  return a.finished.catch(() => {});
}

function openSplitDialog() {
  if (dlgBusy || dlgOpen()) return;
  $('splitDlg').classList.add('open');
  groupsOpen = false;
  state.splitPanelOpen = true;
  renderSplitResults();
  renderSplitConfig();
  $('splitSum').style.visibility = 'hidden'; // the row *becomes* the card
  fitDlg();
  if (!calm()) morph(false);
  // Land in the search box (inside this tap, so phones raise the keyboard) — unless the picker is hidden.
  if ($('splitPicker').style.display !== 'none' && $('splitSearchWrap').style.display !== 'none') $('splitSearch').focus({ preventScroll: true });
}
// Keep the card centred in what's actually visible when the on-screen keyboard is up.
function fitDlg() {
  const d = $('splitDlg');
  const vv = window.visualViewport;
  if (!vv || !dlgOpen()) {
    d.style.top = d.style.height = '';
    return;
  }
  d.style.top = vv.offsetTop + 'px';
  d.style.height = vv.height + 'px';
}
async function closeSplitDialog() {
  if (!dlgOpen() || dlgBusy) return;
  dlgBusy = true;
  $('splitSearch').blur();
  renderSplitSummary(); // so the row shows its new text as the card settles into it
  if (!calm()) await morph(true);
  $('splitDlg').classList.remove('open');
  fitDlg();
  $('splitSum').style.visibility = '';
  state.splitPanelOpen = false;
  $('splitSearch').value = '';
  renderGroupChips();
  dlgBusy = false;
}

// Shared helpers for picking a group / adding a friend.
function pickGroup(id) {
  // A group is exclusive: replace any friends and collapse the picker.
  groupsOpen = false; // the coins come back collapsed if the group is cleared
  state.selGroup = id;
  state.splitFriends = new Map();
  state.splitWeights = {};
  state.splitPayer = null;
  state.splitPanelOpen = false;
  $('splitSearch').value = '';
  renderGroupChips();
}
function addFriend(f) {
  state.selGroup = null;
  state.splitFriends.set(f.id, f);
  state.splitWeights = {};
  $('splitSearch').value = '';
}
function pickFriend(f) {
  addFriend(f);
  state.splitPanelOpen = true;
  renderSplitSelected();
  renderSplitResults(); // the picked friend drops out of the list
  renderSplitConfig();
}

// Chips for the current selection: the chosen group (cover + name), or the chosen
// friends (avatar only — no name, to stay compact).
function renderSplitSelected() {
  const wrap = $('splitSelected');
  if (state.selGroup) {
    const g = state.groups.find((x) => x.id === state.selGroup);
    wrap.innerHTML = `<span class="ng-chip split-group-selected"><span class="split-group-ico" style="${groupCoverBg(g)}"></span>${g ? g.name : 'Group'}<button class="ng-chip-x" data-clear-group aria-label="Remove">×</button></span>`;
    return;
  }
  const friends = [...(state.splitFriends?.values() || [])];
  wrap.innerHTML = friends
    .map(
      (f) => `<span class="split-friend-chip" title="${esc(f.name)}">
        ${f.avatar ? `<img class="split-friend-av" src="${esc(f.avatar)}" alt="" referrerpolicy="no-referrer"/>` : `<span class="split-friend-av">${esc((f.name || '?').charAt(0).toUpperCase())}</span>`}
        <span class="split-friend-name">${esc((f.name || '').split(' ')[0])}</span>
        <button class="split-friend-x" data-remove-friend="${f.id}" aria-label="Remove ${esc(f.name)}">×</button>
      </span>`,
    )
    .join('');
}

// Who can be picked: real groups + friends not already chosen.
function splitPool() {
  const chosen = state.splitFriends || new Map();
  return { groups: state.groups.filter((g) => !g.retired && !g.direct), friends: myFriends().filter((f) => !chosen.has(f.id)) };
}

// Grey "auto-fill" text after what's been typed (e.g. "go" + "a Trip"). Tab / → accepts it, Enter picks it.
function currentCompletion() {
  const v = $('splitSearch').value;
  if (!v.trim() || v !== v.trimStart()) return { m: null, rest: '' };
  const m = topMatch({ q: v, ...splitPool() });
  return { m, rest: completionFor(v, m) };
}
function updateGhost() {
  const g = $('splitGhost');
  g.firstElementChild.textContent = $('splitSearch').value;
  g.lastElementChild.textContent = currentCompletion().rest;
}

let groupsOpen = false; // the Groups strip is expanded (otherwise a stack of "coins")

// Lay out the horizontal group strip so any chip can sit in the middle, and keep the middle one
// highlighted as it scrolls. `focusId` (the best search match) starts centred.
function layoutStrip(focusId) {
  const strip = $('splitStrip');
  const chips = strip ? [...strip.children] : [];
  if (!chips.length) return;
  const w = strip.clientWidth;
  strip.style.paddingLeft = Math.max(0, (w - chips[0].offsetWidth) / 2) + 'px';
  strip.style.paddingRight = Math.max(0, (w - chips[chips.length - 1].offsetWidth) / 2) + 'px';
  const mark = () => {
    const mid = strip.scrollLeft + w / 2;
    let best = chips[0];
    let bd = Infinity;
    chips.forEach((c) => {
      const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid);
      if (d < bd) [best, bd] = [c, d];
    });
    chips.forEach((c) => c.classList.toggle('mid', c === best));
  };
  // Start on the best match, else the middle group — so there's something to scroll to on both sides.
  const focus = (focusId && chips.find((c) => c.dataset.pickGroup === focusId)) || chips[Math.floor((chips.length - 1) / 2)];
  if (focus) strip.scrollLeft = focus.offsetLeft + focus.offsetWidth / 2 - w / 2;
  let raf = 0;
  strip.addEventListener('scroll', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(mark);
  }, { passive: true });
  mark();
}

// Open the Groups strip: the coins fan out from the middle to either side.
function expandGroups() {
  const box = $('splitGroups');
  if (!box || box.classList.contains('open')) return;
  groupsOpen = true;
  box.classList.add('open');
  box.querySelector('.split-sec-btn').setAttribute('aria-expanded', 'true');
  const strip = $('splitStrip');
  if (calm()) return;
  // The coins spread sideways (no vertical movement) as the chips fan out to meet them.
  const coins = [...box.querySelectorAll('.split-coin')];
  coins.forEach((c, i) => c.animate([{ transform: 'none' }, { transform: `translateX(${(i - (coins.length - 1) / 2) * 60}px) scale(1.1)` }], { duration: 320, easing: 'cubic-bezier(.2,.9,.25,1)' }));
  const mid = strip.scrollLeft + strip.clientWidth / 2;
  [...strip.children].forEach((c) => {
    const dx = mid - (c.offsetLeft + c.offsetWidth / 2);
    // (one keyframe → it ends on the chip's real styled state)
    c.animate([{ transform: `translateX(${dx}px) scale(.35)`, opacity: 0 }], { duration: 440, easing: 'cubic-bezier(.2,.9,.25,1)', delay: Math.min(Math.abs(dx) / 12, 70), fill: 'backwards' });
  });
}
function collapseGroups() {
  const box = $('splitGroups');
  if (!box) return;
  groupsOpen = false;
  box.classList.remove('open');
  box.querySelector('.split-sec-btn').setAttribute('aria-expanded', 'false');
}

// The picker body: groups (a stack of coins that opens into a scroll strip), then friends. Live-filters as you type.
async function renderSplitResults() {
  const seq = ++splitSearchSeq;
  const q = $('splitSearch').value.trim();
  const out = $('splitResults');
  updateGhost();
  // Closed (not focused) and nothing typed -> show nothing.
  if (!state.splitPanelOpen && !q && !dlgOpen()) {
    out.innerHTML = '';
    return;
  }
  // A chosen group makes the box inert until it's cleared.
  if (state.selGroup) {
    out.innerHTML = '';
    return;
  }
  const chosen = state.splitFriends || new Map();
  const pool = splitPool();
  const groupMatches = q ? pool.groups.filter((g) => g.name.toLowerCase().includes(q.toLowerCase())) : pool.groups;
  let friends = q ? matchFriends(pool.friends, q) : pool.friends;
  const best = q ? topMatch({ q, groups: pool.groups, friends: pool.friends }) : null;

  const friendRow = (f, sub) =>
    `<button class="member-result friend-row${best?.kind === 'friend' && best.id === f.id ? ' best' : ''}" data-pick-friend="${f.id}" data-name="${encodeURIComponent(f.name)}" data-avatar="${f.avatar ? encodeURIComponent(f.avatar) : ''}">${avatarDot(f)}<span class="fr-main"><span class="fr-name">${highlight(f.name, q)}</span><span class="fr-sub">${esc(sub)}</span></span><span class="member-add-plus">+</span></button>`;

  // Groups. Searching → a vertical list of matches (like friends). Otherwise a stack of "coins" in the
  // middle that fans out left/right into a scroll strip.
  let groupHtml = '';
  if (groupMatches.length && q) {
    const rows = groupMatches
      .map((g) => {
        const n = (g.members || []).length;
        return `<button type="button" class="member-result friend-row group-row${best?.kind === 'group' && best.id === g.id ? ' best' : ''}" data-pick-group="${g.id}"><span class="split-group-ico" style="${groupCoverBg(g)}"></span><span class="fr-main"><span class="fr-name">${highlight(g.name, q)}</span><span class="fr-sub">${n} ${n === 1 ? 'person' : 'people'}</span></span><span class="member-add-plus">+</span></button>`;
      })
      .join('');
    groupHtml = `<div class="split-sec">Groups<i class="split-sec-n">${groupMatches.length}</i></div><div class="split-friends-list">${rows}</div>`;
  } else if (groupMatches.length) {
    const open = groupsOpen;
    const coins =
      groupMatches.slice(0, 5).map((g) => `<span class="split-coin" style="${groupCoverBg(g)}"></span>`).join('') +
      (groupMatches.length > 5 ? `<span class="split-coin more">+${groupMatches.length - 5}</span>` : '');
    const chips = groupMatches
      .map((g) => `<button type="button" class="split-group-chip" data-pick-group="${g.id}"><span class="split-group-ico" style="${groupCoverBg(g)}"></span><span class="split-group-name">${esc(g.name)}</span></button>`)
      .join('');
    groupHtml = `<div class="split-groups${open ? ' open' : ''}" id="splitGroups">
      <button type="button" class="split-sec split-sec-btn" data-groups-toggle aria-expanded="${open}"><span>Groups</span><i class="split-sec-n">${groupMatches.length}</i><svg class="split-sec-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>
      <div class="split-groups-body"><button type="button" class="split-stack" data-groups-stack aria-label="Show ${groupMatches.length} groups">${coins}</button>
      <div class="split-groups-strip" id="splitStrip">${chips}</div></div>
    </div>`;
  }

  let friendRows = friends.map((f) => friendRow(f, sharedGroupNames(f.id, state.groups).join(' · ') || 'Direct splits')).join('');
  if (!friendRows && q && q.replace(/\D/g, '').length >= 10) {
    const u = await findUserByPhone(q);
    if (seq !== splitSearchSeq) return;
    if (u && !chosen.has(u.id)) {
      friends = [u];
      friendRows = friendRow(u, 'On the app');
    }
  }
  const friendHtml = friendRows ? `<div class="split-sec">Friends<i class="split-sec-n">${friends.length}</i></div><div class="split-friends-list">${friendRows}</div>` : '';

  let html = groupHtml + friendHtml;
  if (!html) html = '<div class="member-empty">No match. Search a group name, friend, or mobile number.</div>';
  if (seq !== splitSearchSeq) return;
  out.innerHTML = html;
  layoutStrip();
}

function avatarDot(f) {
  return f.avatar
    ? `<span class="member-row-av member-avatar"><img src="${f.avatar}" alt="" referrerpolicy="no-referrer"/></span>`
    : `<span class="member-row-av member-avatar">${(f.name || '?').charAt(0).toUpperCase()}</span>`;
}

// Show/hide the split-mode + per-member config for the current split target.
function renderSplitConfig() {
  const cfg = $('splitConfig');
  const members = splitMembers();
  renderSplitSummary();
  if (!members.length) {
    cfg.style.display = 'none';
    return;
  }
  cfg.style.display = 'block';
  renderPaidBy();
  document.querySelectorAll('#isplitmode .split-mode').forEach((c) => c.classList.toggle('on', c.dataset.mode === state.selSplitMode));

  const weights = $('splitWeights');
  const exclude = state.splitExclude || (state.splitExclude = new Set());
  if (state.selSplitMode === 'equal') {
    // Each member has a checkbox; only checked members split the bill equally.
    weights.innerHTML = members
      .map((m) => {
        const on = !exclude.has(m.id);
        return `<label class="split-check-row${on ? '' : ' off'}">
          <span class="split-weight-av">${avatarDot(m)}</span>
          <span class="split-weight-name">${m.name}${m.id === state.user?.id && m.name !== 'You' ? ' (you)' : ''}</span>
          <input type="checkbox" class="split-include" data-member="${m.id}" ${on ? 'checked' : ''}/>
          <span class="split-check-box"></span>
        </label>`;
      })
      .join('');
  } else {
    const mode = state.selSplitMode; // amount | percent | shares
    weights.innerHTML = members
      .map((m) => {
        const val = state.splitWeights[m.id] ?? '';
        let affix;
        if (mode === 'percent') affix = `<input type="number" class="split-weight" data-member="${m.id}" value="${val}" placeholder="0" inputmode="decimal" min="0"/><span class="swf-unit swf-suffix">%</span>`;
        else if (mode === 'shares') affix = `<input type="number" class="split-weight" data-member="${m.id}" value="${val}" placeholder="0" inputmode="numeric" min="0"/><span class="swf-unit swf-suffix">×</span>`;
        else affix = `<span class="swf-unit swf-prefix">₹</span><input type="number" class="split-weight" data-member="${m.id}" value="${val}" placeholder="0" inputmode="decimal" min="0"/>`;
        return `<div class="split-weight-row">
          <span class="split-weight-av">${avatarDot(m)}</span>
          <span class="split-weight-name">${m.name}${m.id === state.user?.id && m.name !== 'You' ? ' (you)' : ''}</span>
          <span class="split-weight-field${mode === 'percent' || mode === 'shares' ? ' is-suffix' : ''}">${affix}</span>
        </div>`;
      })
      .join('');
  }
  renderSplitPreview();
  if (state.editGroupExpId && state.groupEditLocked) applyGroupLock();
}

// When every member's split field is filled EXCEPT one, auto-fill that last blank
// field with the remainder so the split always balances:
//   amount  -> (total expense amount) − sum(others)
//   percent -> 100 − sum(others)
// `changed` is the input the user just edited (so we don't overwrite it). Only fires
// Auto-balance the "remainder" person for amount / percent. When exactly one field is
// blank, that person becomes the auto-filled remainder holder; thereafter, editing ANY
// other field keeps re-adjusting them (so 2→48, then 25→75, etc. stays balanced). If
// the user edits the auto-filled field itself, they take control and it's released.
function autoFillLastWeight(changed) {
  if (state.selSplitMode === 'shares') return; // ratios have no fixed total to balance
  const inputs = [...$('splitWeights').querySelectorAll('.split-weight')];
  if (inputs.length < 2) return;

  // If the user typed into the auto-filled field, stop auto-managing it.
  if (changed && changed.dataset.member === state.splitAutoId) {
    state.splitAutoId = null;
    return;
  }

  // Pick the remainder holder: a freshly-blank field (exactly one), else the field we
  // were already auto-filling. Never the field being edited.
  const blanks = inputs.filter((i) => i.value.trim() === '' && i !== changed);
  let target = null;
  if (blanks.length === 1) target = blanks[0];
  else if (state.splitAutoId) target = inputs.find((i) => i.dataset.member === state.splitAutoId && i !== changed) || null;
  if (!target) return;

  const filledSum = inputs.filter((i) => i !== target).reduce((s, i) => s + (parseFloat(i.value) || 0), 0);
  const cap = state.selSplitMode === 'percent' ? 100 : readAmount() || 0;
  const remainder = Math.max(0, Math.round((cap - filledSum) * 100) / 100);
  target.value = remainder;
  state.splitWeights[target.dataset.member] = remainder;
  state.splitAutoId = target.dataset.member; // remember to keep adjusting it
}

function renderSplitPreview() {
  const el = $('splitPreview');
  const memberObjs = activeSplitMembers();
  const members = memberObjs.map((m) => m.id);
  // Equal mode with everyone unchecked: warn instead of silently splitting.
  if (state.selSplitMode === 'equal' && !members.length) {
    el.textContent = 'Select at least one person to split with.';
    el.style.color = 'var(--neg)';
    return;
  }
  el.style.color = '';
  const amt = readAmount();
  if (!members.length || !amt || amt <= 0) {
    el.textContent = '';
    return;
  }
  try {
    const shares = computeSplits({ amount: amt, members, mode: state.selSplitMode, weights: state.splitWeights, payerId: effectivePayer() });
    const byId = Object.fromEntries(shares.map((s) => [s.userId, s.share]));
    el.textContent = memberObjs.map((m) => `${m.name.split(' ')[0]}: ${fmt(byId[m.id] || 0)}`).join('  ·  ');
    // Flag a mismatch live for amount / percent so it's obvious before saving.
    const sumW = members.reduce((s, id) => s + (Number(state.splitWeights[id]) || 0), 0);
    if (state.selSplitMode === 'amount' && Math.abs(sumW - amt) > 0.01) {
      el.textContent += `  —  ${sumW > amt ? 'over' : 'short'} by ${fmt(Math.abs(amt - sumW))}`;
      el.style.color = 'var(--neg)';
    } else if (state.selSplitMode === 'percent' && Math.abs(sumW - 100) > 0.01) {
      el.textContent += `  —  totals ${sumW}% (needs 100%)`;
      el.style.color = 'var(--neg)';
    }
  } catch (e) {
    el.textContent = '';
  }
}

// Restore the standard add/edit form fields (undo the personal-edit hiding).
function restoreFormFields() {
  $('amtField').style.display = '';
  $('idate').closest('.field').style.display = '';
}

export function showAdd() {
  state.editId = null;
  state.editMySplitId = null;
  restoreFormFields();
  state.selCat = initialCat();
  state.selPay = initialPay();
  state.selGroup = null;
  state.splitFriends = new Map();
  state.splitPanelOpen = false;
  state.selSplitMode = 'equal';
  state.splitWeights = {};
  state.splitExclude = new Set();
  state.splitAutoId = null;
  state.splitPayer = null;
  state.payerLocked = false;
  state.editGroupExpId = null;
  state.groupEditLocked = false;
  state.groupPickLocked = false;
  $('iamt').disabled = false;
  const note0 = $('groupLockNote');
  if (note0) note0.style.display = 'none';
  setFormTitle('Add expense');
  renderCatChips();
  renderPayChips();
  renderGroupChips();
  $('iamt').value = '';
  $('idesc').value = '';
  $('idate').value = isoDay(new Date());
  syncDateLabel();
  setSpentTime(null);
  navTo('add'); // records the previous screen so Back/Save can return to it
  setTimeout(() => $('iamt').focus(), 100);
}

// Open the add form pre-tagged to a specific group, with the group locked (no
// "Just me" or other groups) — used by the + button on the group detail page.
export function showAddForGroup(groupId) {
  showAdd();
  const g = state.groups.find((x) => x.id === groupId);
  if (!g) return; // not a real group; leave as normal add
  if (g.retired) {
    // Retired groups are read-only; fall back to a normal (Just me) add.
    toastError('This group is retired — reactivate it to add expenses.');
    return;
  }
  state.selGroup = groupId;
  state.groupPickLocked = true;
  renderGroupChips();
}

export function showEdit(id) {
  const r = state.recs.find((x) => x.id === id);
  if (!r) return;
  state.editId = id;
  state.editGroupExpId = null;
  state.editMySplitId = null;
  state.groupEditLocked = false;
  restoreFormFields();
  $('iamt').disabled = false;
  state.selCat = r.cat;
  state.selPay = r.pay || initialPay();
  // If the record's category was deleted, keep it selectable for this edit.
  if (!state.CATS.find((c) => c.n === state.selCat)) {
    state.CATS.push({ n: state.selCat, e: '📦', c: '#808B96' });
  }
  // Same treatment for a payment method that was removed.
  if (state.selPay && !state.PAYS.find((p) => p.n === state.selPay)) {
    state.PAYS.push({ n: state.selPay, e: '💰' });
  }
  setFormTitle('Edit expense');
  // Allow tagging a group to MOVE this personal expense into a group.
  state.selGroup = null;
  state.splitFriends = new Map();
  state.splitPanelOpen = false;
  state.selSplitMode = 'equal';
  state.splitWeights = {};
  state.splitExclude = new Set();
  state.splitAutoId = null;
  state.splitPayer = null;
  state.payerLocked = false;
  renderCatChips();
  renderPayChips();
  renderGroupChips();
  $('iamt').value = r.amt;
  $('idesc').value = r.desc || '';
  $('idate').value = r.date;
  syncDateLabel();
  setSpentTime(effectiveTime(r.time, r.updated || r.id)); // older entries: when they were last saved
  navTo('add');
  setTimeout(() => $('iamt').focus(), 100);
}

// Open the form to edit an existing group expense (payer only). Prefills the
// amount/description/category/date, tags the group, and restores the split mode.
// Existing per-member shares seed the weights so "amount" mode shows current values.
export function openEditGroup(gid) {
  const exp = state.groupExpenses.find((e) => e.id === gid);
  if (!exp) return;
  if (!canManageExpense(exp, state.user?.id)) {
    toastError('Only the person who paid or added this expense can edit it.');
    return;
  }
  state.editId = null;
  state.editGroupExpId = gid;
  state.editMySplitId = null;
  restoreFormFields();
  // Lock the money-affecting fields when someone's already settled OR the group
  // is retired (read-only balances). Category / payment / note stay editable.
  state.groupEditLocked = expenseHasPayment(gid) || isGroupRetired(exp.group_id);
  state.splitPayer = exp.payer_id;
  // Only whoever logged it may hand it to another payer, and never once it's locked.
  state.payerLocked = state.groupEditLocked || loggedBy(exp) !== state.user?.id;
  state.selCat = exp.category || initialCat();
  state.selPay = exp.pay || initialPay();
  state.selGroup = exp.group_id;
  state.selSplitMode = exp.split_mode || 'equal';
  // Seed weights from current splits (used by amount/percent modes).
  state.splitWeights = {};
  const splits = state.mySplits.filter((s) => s.expense_id === gid);
  if (state.selSplitMode === 'amount') {
    splits.forEach((s) => (state.splitWeights[s.debtor_id] = Number(s.share_amount)));
  } else if (state.selSplitMode === 'percent') {
    const total = Number(exp.amount) || 1;
    splits.forEach((s) => (state.splitWeights[s.debtor_id] = Math.round((Number(s.share_amount) / total) * 100)));
  }
  if (!state.CATS.find((c) => c.n === state.selCat)) {
    state.CATS.push({ n: state.selCat, e: '📦', c: '#808B96' });
  }
  setFormTitle('Edit group expense');
  renderCatChips();
  renderPayChips();
  renderGroupChips();
  $('iamt').value = exp.amount;
  $('idesc').value = exp.description || '';
  $('idate').value = exp.spent_on;
  syncDateLabel();
  setSpentTime(effectiveTime(exp.spent_at, exp.created_at ? new Date(exp.created_at).getTime() : null));
  // When a payment has already been made, lock the money-affecting fields.
  applyGroupLock();
  navTo('add');
  setTimeout(() => $('iamt').focus(), 100);
}

// Open a limited form for a debtor to personalize their OWN settled share of a
// group expense — category, payment type, and note only. Amount, group tag, and
// split are hidden; nothing here affects other members or the shared expense.
export function openEditMySplit(splitId) {
  const split = state.mySplits.find((s) => s.id === splitId && s.debtor_id === state.user?.id);
  if (!split) return;
  const exp = state.groupExpenses.find((e) => e.id === split.expense_id);
  state.editId = null;
  state.editGroupExpId = null;
  state.groupEditLocked = false;
  state.editMySplitId = splitId;
  state.selGroup = null; // no group tagging in this personal-edit mode
  // Personal category defaults to any prior override, else the expense's category.
  state.selCat = split.cat || exp?.category || initialCat();
  if (!state.CATS.find((c) => c.n === state.selCat)) {
    state.CATS.push({ n: state.selCat, e: '📦', c: '#808B96' });
  }
  state.selPay = split.pay || initialPay();
  setFormTitle('Personalize expense');
  // Hide amount + group/split; show only category, payment, note.
  $('amtField').style.display = 'none';
  $('groupField').style.display = 'none';
  $('idate').closest('.field').style.display = 'none';
  renderCatChips();
  renderPayChips();
  $('idesc').value = split.note || exp?.description || '';
  navTo('add');
}

// Enable/disable amount, group picker, and split-mode based on state.groupEditLocked.
function applyGroupLock() {
  const locked = state.groupEditLocked;
  $('iamt').disabled = locked;
  document.querySelectorAll('#splitPicker .split-search, #isplitmode .pay-chip, #splitWeights .split-weight').forEach((el) => {
    if (el.tagName === 'INPUT') el.disabled = locked;
    el.classList.toggle('locked', locked);
  });
  let note = $('groupLockNote');
  if (locked) {
    if (!note) {
      note = document.createElement('div');
      note.id = 'groupLockNote';
      note.className = 'lock-note';
      $('groupField').appendChild(note);
    }
    // Distinguish the two lock reasons for a clearer message.
    const retired = state.selGroup && isGroupRetired(state.selGroup);
    note.textContent = retired
      ? 'This group is retired — amount and split are locked. You can still edit the note, category, payment and date.'
      : 'Payments have been made against this expense — amount, group, split and payer are locked. You can still edit the note, category and date.';
    note.style.display = 'block';
  } else if (note) {
    note.style.display = 'none';
  }
}

// ---- Spent time ("HH:MM", no seconds) ---------------------------------------
// Untouched it reads "Now" and the moment you save is used; set it (or edit an entry that has one)
// and that time is kept. The native <input type="time" id="itime"> holds the value.
let timeSet = false;
function syncTimeLabel() {
  const v = normalizeTime($('itime').value);
  $('timeText').textContent = timeSet && v ? format12(v) : 'Now';
  $('timeReset').hidden = !(timeSet && v);
  $('timeBtn').classList.toggle('set', timeSet && !!v);
}
function setSpentTime(t) {
  const v = normalizeTime(t);
  $('itime').value = v || '';
  timeSet = !!v;
  syncTimeLabel();
}
const spentTimeToSave = () => (timeSet && normalizeTime($('itime').value)) || hhmm();

function initTimePicker() {
  $('timeBtn').onclick = () => {
    const inp = $('itime');
    if (!inp.value) inp.value = hhmm(); // the picker opens on the current time
    if (typeof inp.showPicker === 'function') {
      try {
        inp.showPicker();
        return;
      } catch {
        /* fall through */
      }
    }
    inp.focus();
    inp.click();
  };
  $('itime').addEventListener('change', () => {
    timeSet = !!normalizeTime($('itime').value);
    syncTimeLabel();
  });
  $('timeReset').onclick = () => setSpentTime(null);
}

// ---- Date stepper ---------------------------------------------------------
// The native <input type="date" id="idate"> stays the source of truth (all
// value reads/writes elsewhere keep working); the stepper just drives it.

// Refresh the friendly label ("Today" / "Yesterday" / "Wed, 5 Feb") from idate.
export function syncDateLabel() {
  const v = $('idate').value || isoDay(new Date());
  $('dsLabel').textContent = friendlyDate(v);
}

// Move the selected date by `delta` days and update the label.
function stepDate(delta) {
  const cur = $('idate').value ? new Date($('idate').value + 'T00:00:00') : new Date();
  cur.setDate(cur.getDate() + delta);
  $('idate').value = isoDay(cur);
  syncDateLabel();
}

function initDateStepper() {
  $('dsPrev').onclick = () => stepDate(-1);
  $('dsNext').onclick = () => stepDate(1);
  // Tap the label to open the native calendar for far-off dates.
  $('dsLabel').onclick = () => {
    const inp = $('idate');
    if (typeof inp.showPicker === 'function') {
      try {
        inp.showPicker();
        return;
      } catch {
        /* fall through to focus */
      }
    }
    inp.focus();
    inp.click();
  };
  // Keep the label in sync if the native picker changes the value.
  $('idate').addEventListener('change', syncDateLabel);

  // Swipe left = previous day, right = next day (matches the ‹ / › arrows).
  let startX = null;
  let startY = null;
  const stepper = $('dateStepper');
  stepper.addEventListener(
    'touchstart',
    (e) => {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    },
    { passive: true },
  );
  stepper.addEventListener(
    'touchend',
    (e) => {
      if (startX == null) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      startX = startY = null;
      // Horizontal swipe past the threshold, and clearly more horizontal than vertical.
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        stepDate(dx > 0 ? -1 : 1); // swipe right -> yesterday (past), left -> tomorrow (future)
      }
    },
    { passive: true },
  );
}

export function initAddEdit() {
  $('addbtn').onclick = showAdd;
  initDateStepper();
  initTimePicker();

  $('backbtn').onclick = () => {
    // Return to whichever screen opened the form (home, category, group detail…).
    const to = navBack();
    renderForScreen(to);
  };

  bindWheelPill($('catWin'), $('catPill'), catWheelConfig, (it) => {
    if (it.key === '__new') return openCatModal();
    state.selCat = it.key;
    renderCatChips();
  }, 'left');
  bindWheelPill($('payWin'), $('payPill'), payWheelConfig, (it) => {
    if (it.key === '__new') return openPayModal();
    setPayChip(it.key);
  }, 'right');

  // Split-with dialog: the summary row opens it; type in the search to filter groups/friends.
  $('splitSum').addEventListener('click', openSplitDialog);
  window.visualViewport?.addEventListener('resize', fitDlg);
  window.visualViewport?.addEventListener('scroll', fitDlg);
  $('splitDlgDone').addEventListener('click', closeSplitDialog);
  $('splitDlgBack').addEventListener('click', closeSplitDialog);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && dlgOpen()) closeSplitDialog();
  });
  $('splitSearch').addEventListener('focus', () => {
    state.splitPanelOpen = true;
    renderSplitResults();
  });
  $('splitSearch').addEventListener('input', renderSplitResults);
  // Live auto-fill: Tab / → takes the grey completion, Enter picks the best match.
  $('splitSearch').addEventListener('keydown', (e) => {
    const el = $('splitSearch');
    const { m, rest } = currentCompletion();
    if ((e.key === 'Tab' || e.key === 'ArrowRight') && rest && el.selectionStart === el.value.length) {
      e.preventDefault();
      el.value += rest;
      renderSplitResults();
    } else if (e.key === 'Enter' && m) {
      e.preventDefault();
      if (m.kind === 'group') pickGroup(m.id);
      else pickFriend(splitPool().friends.find((f) => f.id === m.id) || { id: m.id, name: m.name, avatar: null });
    }
  });
  // Tapping a result must NOT blur the search input (which would close the panel via
  // the blur timer). Prevent the default focus-steal so the input keeps focus and the
  // panel stays open — essential for picking multiple friends in a row.
  $('splitResults').addEventListener('mousedown', (e) => {
    if (e.target.closest('[data-pick-friend], [data-pick-group], [data-groups-toggle], [data-groups-stack]')) e.preventDefault();
  });
  // Pick a group or friend from the results.
  $('splitResults').addEventListener('click', (e) => {
    const tog = e.target.closest('[data-groups-toggle]');
    const stack = e.target.closest('[data-groups-stack]');
    const gBtn = e.target.closest('[data-pick-group]');
    const fBtn = e.target.closest('[data-pick-friend]');
    if (stack) {
      expandGroups();
    } else if (tog) {
      if ($('splitGroups').classList.contains('open')) collapseGroups();
      else expandGroups();
    } else if (gBtn) {
      // In the strip it works like a wheel: a chip that isn't in the middle is brought there; the middle one picks.
      if (gBtn.closest('#splitStrip') && !gBtn.classList.contains('mid')) {
        const strip = $('splitStrip');
        strip.scrollTo({ left: gBtn.offsetLeft + gBtn.offsetWidth / 2 - strip.clientWidth / 2, behavior: 'smooth' });
        return;
      }
      pickGroup(gBtn.dataset.pickGroup);
    } else if (fBtn) {
      // Friends are multi-select: add and KEEP the panel open so more can be picked.
      const av = fBtn.dataset.avatar ? decodeURIComponent(fBtn.dataset.avatar) : null;
      pickFriend({ id: fBtn.dataset.pickFriend, name: decodeURIComponent(fBtn.dataset.name), avatar: av });
    }
  });
  // Remove a selection (clear the group, or remove a friend chip).
  $('splitSelected').addEventListener('click', (e) => {
    if (e.target.closest('[data-clear-group]')) {
      state.selGroup = null;
    } else {
      const rm = e.target.closest('[data-remove-friend]');
      if (!rm) return;
      state.splitFriends.delete(rm.dataset.removeFriend);
    }
    state.splitWeights = {};
    renderGroupChips();
  });

  // "Paid by" picker.
  $('splitPaidBy').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-payer]');
    if (!chip || state.payerLocked || chip.dataset.payer === effectivePayer()) return;
    state.splitPayer = chip.dataset.payer;
    renderSplitConfig(); // preview: the rounding remainder follows the payer
  });

  // Split-mode selector.
  $('isplitmode').addEventListener('click', (e) => {
    if (state.groupEditLocked) return; // locked once a payment is made
    const chip = e.target.closest('.split-mode');
    if (!chip || chip.dataset.mode === state.selSplitMode) return;
    state.selSplitMode = chip.dataset.mode;
    // Weights mean different things per mode (₹ vs % vs ratio), so don't carry them over.
    state.splitWeights = {};
    state.splitAutoId = null;
    renderSplitConfig();
  });

  // Equal-mode include/exclude checkboxes.
  $('splitWeights').addEventListener('change', (e) => {
    const box = e.target.closest('.split-include');
    if (!box) return;
    const id = box.dataset.member;
    if (box.checked) state.splitExclude.delete(id);
    else state.splitExclude.add(id);
    renderSplitConfig();
  });

  // Per-member weight inputs (amount / percent / shares modes).
  $('splitWeights').addEventListener('input', (e) => {
    const input = e.target.closest('.split-weight');
    if (!input) return;
    state.splitWeights[input.dataset.member] = parseFloat(input.value) || 0;
    autoFillLastWeight(input); // once only one person is blank, fill their remainder
    renderSplitPreview();
  });

  initAmountCalc();

  // Keep the split preview in sync as the amount changes.
  $('iamt').addEventListener('input', () => {
    renderSplitPreview();
  });
  onAmountChange(renderSaveLabel);

  $('savebtn').onclick = async function () {
    const btn = $('savebtn');
    if (btn.disabled) return; // guard against double-submit
    setBusy(btn, true);
    btn.textContent = 'Saving…';
    try {
      await doSave();
    } finally {
      setBusy(btn, false);
      renderSaveLabel();
    }
  };

  async function doSave() {
    // Personal-edit mode: only my category/payment/note on a settled group split.
    if (state.editMySplitId) {
      const ok = await updateMySplitMeta(state.editMySplitId, {
        cat: state.selCat,
        pay: state.selPay,
        note: $('idesc').value.trim() || null,
      });
      if (ok) {
        state.editMySplitId = null;
        renderForScreen(navBack());
      }
      return;
    }

    const amt = readAmount();
    if (!amt || amt <= 0) {
      $('iamt').focus();
      return;
    }
    const desc = $('idesc').value.trim();
    const date = $('idate').value || isoDay(new Date());
    const time = spentTimeToSave();

    // Split expense: a chosen group, an in-group locked add, editing an existing group
    // expense, moving a personal expense into a group, OR splitting with loose friends
    // (resolved to a hidden "direct" container). Not for plain personal edits.
    const hasFriends = state.splitFriends && state.splitFriends.size > 0;
    if ((state.selGroup || hasFriends) && !state.editMySplitId) {
      // Loose friends with no group -> find/create the direct container, then treat it
      // like any group below.
      if (!state.selGroup && hasFriends) {
        const gid = await findOrCreateDirectSplit([...state.splitFriends.keys()]);
        if (!gid) {
          toastError('Could not set up the split. Try again.');
          return;
        }
        state.selGroup = gid;
      }
      // Retired group, or someone has already settled: labels (and date) only — amount and
      // split are frozen. Skip the split rebuild entirely: re-inserting the splits would
      // reset already-settled shares back to pending.
      if (state.editGroupExpId && (isGroupRetired(state.selGroup) || state.groupEditLocked)) {
        const exp = state.groupExpenses.find((e) => e.id === state.editGroupExpId);
        const ok = await updateGroupExpenseMeta({
          expenseId: state.editGroupExpId,
          description: desc,
          category: state.selCat,
          pay: exp && exp.payer_id === state.user?.id ? state.selPay : exp?.pay ?? null,
          spentOn: isGroupRetired(state.selGroup) ? undefined : date,
          spentAt: isGroupRetired(state.selGroup) ? undefined : time,
        });
        if (ok) {
          state.editGroupExpId = null;
          state.groupEditLocked = false;
          toastSuccess('Updated');
          renderForScreen(navBack());
        }
        return;
      }
      const members = activeSplitMembers().map((m) => m.id);
      if (!members.length) {
        toastError('Pick at least one person to split with.');
        return;
      }
      // Validate the split adds up before saving (no silent remainder absorption).
      const sumW = members.reduce((s, id) => s + (Number(state.splitWeights[id]) || 0), 0);
      if (state.selSplitMode === 'amount' && Math.abs(sumW - amt) > 0.01) {
        toastError(`Amounts add up to ${fmt(sumW)}, but the total is ${fmt(amt)}.`);
        return;
      }
      if (state.selSplitMode === 'percent' && Math.abs(sumW - 100) > 0.01) {
        toastError(`Percentages add up to ${sumW}%, but they must total 100%.`);
        return;
      }
      if (state.selSplitMode === 'shares' && sumW <= 0) {
        toastError('Enter a share for at least one person.');
        return;
      }
      let shares;
      try {
        shares = computeSplits({ amount: amt, members, mode: state.selSplitMode, weights: state.splitWeights, payerId: effectivePayer() });
      } catch (err) {
        toastError('Check the split values: ' + err.message);
        return;
      }
      const payerId = effectivePayer();
      // The payment method is the payer's; when someone else paid we don't know theirs.
      const pay = payerId === state.user?.id ? state.selPay : null;
      const ok = state.editGroupExpId
        ? await editGroupExpense({
            expenseId: state.editGroupExpId,
            amount: amt,
            description: desc,
            category: state.selCat,
            pay,
            payerId,
            spentOn: date,
            spentAt: time,
            splitMode: state.selSplitMode,
            shares,
          })
        : await saveGroupExpense({
            groupId: state.selGroup,
            amount: amt,
            description: desc,
            category: state.selCat,
            pay,
            payerId,
            spentOn: date,
            spentAt: time,
            splitMode: state.selSplitMode,
            shares,
          });
      if (ok) {
        // The shared expense id to land on: the returned new id, or the one edited.
        const savedExpId = state.editGroupExpId || (typeof ok === 'string' ? ok : null);
        // Converting an existing personal expense: remove the local record (it
        // now lives in the group). Tombstone it if cloud sync is on.
        if (state.editId) {
          const rec = state.recs.find((r) => r.id === state.editId);
          if (rec && syncOn()) pushRecord({ ...rec, deleted: true, updated: Date.now() });
          state.recs = state.recs.filter((r) => r.id !== state.editId);
          persist();
          toastSuccess('Moved to group');
        }
        // Return to whichever screen opened the form, restoring its scroll. When added
        // from a group's detail page that's the group itself; otherwise home/category.
        state.groupPickLocked = false;
        state.editGroupExpId = null;
        const to = navBack();
        // Land on the shared row in the home list (switching month if needed). When
        // returning to the group detail instead, its own focusGroupExpId path handles it.
        if (to === 'home' && savedExpId) focusHomeOnRecord(date, { expId: savedExpId });
        renderForScreen(to);
      }
      return;
    }

    let savedId = null;
    if (state.editId) {
      const idx = state.recs.findIndex((r) => r.id === state.editId);
      if (idx > -1) {
        state.recs[idx] = { ...state.recs[idx], amt, cat: state.selCat, pay: state.selPay, desc, date, time, updated: Date.now() };
        pushRecord(state.recs[idx]);
        savedId = state.recs[idx].id;
      }
    } else {
      const rec = { id: Date.now(), amt, cat: state.selCat, pay: state.selPay, desc, date, time, updated: Date.now() };
      state.recs.push(rec);
      pushRecord(rec);
      savedId = rec.id;
    }
    persist();
    // Return to the screen that opened the form, restoring its scroll position. When
    // that's home, consumeHomeFocus then nudges to the saved row (block:'nearest', so
    // no movement if it's already where you were).
    const to = navBack();
    if (to === 'home' && savedId != null) focusHomeOnRecord(date, { recId: savedId });
    renderForScreen(to);
  }
}
