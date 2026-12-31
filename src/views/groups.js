// Groups screen: a list of the user's groups (with create/join controls), and a
// per-group detail view showing expenses, each member's effective balance, and
// the current user's pending shares with "Mark my share done" buttons.

import { state, groupCollapsed } from '../state.js';
import { cloudEnabled } from '../supabase.js';
import { fmt } from '../format.js';
import { friendlyDate, catByName } from '../format.js';
import { $ } from '../dom.js';
import { loadCloudData, maybeCloseBooks, markShareDone, deleteGroupExpense, settleUpWithMember, settleSimplifiedTransfer, deleteGroup, setGroupRetired, setGroupSimplify, myFriends, addMemberToGroup, findUserByPhone, leaveGroup, groupDisplayName, directNameParts, loadMessages, sendMessage, retryMessage, discardMessage, joinChatPresence, leaveChatPresence, onMessage, onMessageStatus } from '../features/groups.js';
import { openEditGroup, showAddForGroup } from './addEdit.js';
import { expenseHasPayment, owedByUserInGroup, owedToUserInGroup, totalShareInGroup } from '../cloudrows.js';
import { toastError, toastSuccess } from '../toast.js';
import { countTo, collapseOut, playEnter, withBusy } from '../motion.js';
import { canManageExpense, addedOnBehalf } from '../payer.js';
import { simplifyOffBlocked, SIMPLIFY_LOCKED_MSG } from '../simplifyGuard.js';
import { settleContext, shareSettled, perShareSettleAllowed } from '../simplifiedSettle.js';
import { icon } from '../icons.js';
import { matchFriends } from '../friends.js';
import { downscaleImage } from '../imgutil.js';
import { confirmModal, settleSheet } from '../confirm.js';
import { setGroupIcon, renameGroup, uploadGroupImage, setGroupPhoto } from '../features/groups.js';
import { skelExpenseList, skelGroupTiles, skelChat } from '../skeleton.js';
import { resist, unresist, springStep, settled } from '../rubberband.js';
import { enhanceSwipe } from './swipe.js';
import { setCrew, closeCrew, initHeroCrew } from './heroCrew.js';
import { toggleRow, rowShow, bindRowKeys, roleTag, morePeople, moreTop, openKeys, restoreOpen } from './rowMore.js';
import { esc } from '../splitSearch.js';
import { layoutMessages, nextFlags, localDay, hueOf } from '../chatmodel.js';
import { navTo, navBack, navReset, setReturnViaHandler, setUrlExtras, setUrlParam, refreshUrl } from '../nav.js';
import { renderForScreen } from './nav-render.js';
import { buildUpiLink } from '../upi.js';
import { effectiveTime, format12, spentTs } from '../spenttime.js';
import { pendingProfileActions, openProfileEdit } from '../features/profile.js';
import { LOCKED_DELETE_MSG, leaveBlocked, LEAVE_BLOCKED_MSG } from '../integrity.js';

// Preset icons + gradient cover themes for the group cover editor.
// Each cover is a full-cover, multi-colour vector SVG scene, inlined as a data-URI
// and stretched to fill (center/cover). Encode fully and escape ( ) ' — which
// encodeURIComponent leaves raw — so the value is valid inside url(...) and an HTML
// style="" attribute. Consumers assign the string to `background` and get a scene.
function scene(inner, w = 120, h = 120) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${inner}</svg>`;
  const enc = encodeURIComponent(svg).replace(/[()']/g, (m) => ({ '(': '%28', ')': '%29', "'": '%27' }[m]));
  return `url(data:image/svg+xml,${enc}) center/cover no-repeat`;
}
// A linear-gradient <defs> + rect base for a scene.
const grad = (id, c1, c2) => `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="120" height="120" fill="url(#${id})"/>`;

// Ready-made cover themes: colourful vector scenes. id is stored in groups.color;
// ids are stable for backward-compat.
export const GROUP_THEMES = {
  // Ocean: layered translucent waves in several blues + a sun disc.
  ocean: scene(`${grad('g', '#1E3A5F', '#2E7FB8')}<circle cx="92" cy="26" r="16" fill="#FFE08A" opacity=".85"/><path d="M0 78 Q30 62 60 78 T120 78 V120 H0Z" fill="#3E8FD0" opacity=".55"/><path d="M0 92 Q30 78 60 92 T120 92 V120 H0Z" fill="#6FB6E8" opacity=".5"/><path d="M0 104 Q30 92 60 104 T120 104 V120 H0Z" fill="#BFE4F7" opacity=".45"/>`),
  // Forest: overlapping triangle trees in greens under a mint sky.
  forest: scene(`${grad('g', '#8FE3B5', '#1A6B3A')}<circle cx="26" cy="24" r="12" fill="#FFF3B0" opacity=".8"/><path d="M60 30 L92 96 L28 96Z" fill="#1E7D45" opacity=".9"/><path d="M32 46 L58 100 L6 100Z" fill="#2FA968" opacity=".85"/><path d="M92 50 L116 100 L68 100Z" fill="#16603A" opacity=".85"/>`),
  // Grape: confetti dots + arcs in purples/pinks.
  grape: scene(`${grad('g', '#5B2C6F', '#9B59B6')}<circle cx="30" cy="30" r="18" fill="#C071E0" opacity=".7"/><circle cx="90" cy="80" r="26" fill="#7E3F9C" opacity=".6"/><circle cx="86" cy="26" r="7" fill="#FFB3E6"/><circle cx="24" cy="86" r="6" fill="#E6B3FF"/><circle cx="60" cy="54" r="5" fill="#FFD6F5"/>`),
  // Sunset: banded sun over warm gradient with clouds.
  sunset: scene(`${grad('g', '#FF8A5B', '#C0392B')}<circle cx="60" cy="48" r="30" fill="#FFD36B" opacity=".9"/><rect x="20" y="44" width="80" height="6" fill="#FF8A5B" opacity=".8"/><rect x="20" y="56" width="80" height="6" fill="#FF8A5B" opacity=".8"/><path d="M0 96 Q30 84 64 96 T120 92 V120 H0Z" fill="#8E2C24" opacity=".7"/>`),
  // Amber: rays fanning from a corner sun.
  amber: scene(`${grad('g', '#FFC24D', '#D35400')}<g fill="#FFE9A8" opacity=".55"><path d="M0 0 L60 0 L0 40Z"/><path d="M0 40 L0 90 L44 0Z" opacity=".7"/></g><circle cx="0" cy="0" r="16" fill="#FFF6D0"/><circle cx="88" cy="90" r="22" fill="#B34700" opacity=".5"/>`),
  // Teal: bubbles + arc in teals/cyans.
  teal: scene(`${grad('g', '#0E6655', '#2BC4B6')}<circle cx="34" cy="40" r="24" fill="#7FF0DE" opacity=".55"/><circle cx="92" cy="86" r="18" fill="#0B4F44" opacity=".6"/><circle cx="90" cy="30" r="8" fill="#CFFFF4"/><circle cx="46" cy="90" r="6" fill="#9FF6E6"/>`),
  // Sky: clouds + sun on a blue gradient.
  sky: scene(`${grad('g', '#2874A6', '#7FB6F5')}<circle cx="30" cy="28" r="15" fill="#FFF4C2" opacity=".9"/><ellipse cx="80" cy="52" rx="30" ry="14" fill="#EAF4FF" opacity=".8"/><ellipse cx="40" cy="82" rx="26" ry="12" fill="#CFE6FF" opacity=".7"/>`),
  // Rose: petals / blobs in pinks + magenta.
  rose: scene(`${grad('g', '#FF9EB5', '#C0398C')}<circle cx="34" cy="36" r="22" fill="#FFD1E0" opacity=".7"/><circle cx="88" cy="82" r="26" fill="#9C2E74" opacity=".6"/><circle cx="92" cy="30" r="10" fill="#FFC2DE"/><path d="M0 96 Q30 82 62 96 T120 92 V120 H0Z" fill="#7E2A63" opacity=".55"/>`),
  // Slate: geometric facets in cool greys/blues.
  slate: scene(`${grad('g', '#2C3E50', '#6B7C8F')}<path d="M0 0 L70 0 L0 70Z" fill="#41576E" opacity=".8"/><path d="M120 40 L120 120 L40 120Z" fill="#22303F" opacity=".8"/><path d="M120 0 L120 46 L74 0Z" fill="#8296AB" opacity=".55"/>`),
  // Mint: leaf arcs + dots in fresh greens.
  mint: scene(`${grad('g', '#1A8F5A', '#8FE3B5')}<path d="M0 20 Q60 0 120 20 L120 0 L0 0Z" fill="#BFF3D6" opacity=".6"/><circle cx="90" cy="80" r="24" fill="#12784A" opacity=".55"/><circle cx="30" cy="86" r="14" fill="#5FCf95" opacity=".7"/><circle cx="74" cy="30" r="7" fill="#EAFBF1"/>`),
  // Aurora: sweeping bands of teal/purple/pink over deep indigo with stars.
  aurora: scene(`${grad('g', '#241C4E', '#3B2B7A')}<path d="M0 40 Q40 10 120 34 L120 54 Q40 34 0 62Z" fill="#3DD6C4" opacity=".55"/><path d="M0 62 Q50 34 120 54 L120 78 Q50 60 0 86Z" fill="#8A5CF0" opacity=".5"/><path d="M0 86 Q50 62 120 78 L120 100 Q50 88 0 108Z" fill="#F06CC0" opacity=".45"/><circle cx="24" cy="24" r="2" fill="#fff"/><circle cx="70" cy="18" r="1.6" fill="#fff"/><circle cx="102" cy="30" r="2" fill="#fff"/>`),
  // Coral: warm reef bubbles in coral/peach/gold.
  coral: scene(`${grad('g', '#FF6B6B', '#FF9E7A')}<circle cx="30" cy="34" r="22" fill="#FFC27A" opacity=".7"/><circle cx="92" cy="82" r="26" fill="#E24A6B" opacity=".55"/><circle cx="94" cy="28" r="9" fill="#FFE3B0"/><circle cx="26" cy="90" r="8" fill="#FFB199"/><circle cx="60" cy="58" r="5" fill="#FFF0D6"/>`),
  // Citrus: bright lime + orange wedges on a sunny field.
  citrus: scene(`${grad('g', '#F9D423', '#FF7E5F')}<circle cx="40" cy="46" r="30" fill="#B6E62E" opacity=".7"/><path d="M40 46 L70 30 A34 34 0 0 1 74 62Z" fill="#FF8A3D" opacity=".7"/><circle cx="96" cy="94" r="18" fill="#E85D2A" opacity=".55"/><circle cx="98" cy="24" r="7" fill="#FFF4B0"/>`),
  // Berry: layered berry-toned hills in magenta/violet.
  berry: scene(`${grad('g', '#7A1F5C', '#C0398C')}<circle cx="90" cy="26" r="14" fill="#FFC7E6" opacity=".85"/><path d="M0 84 Q40 60 80 84 T120 80 V120 H0Z" fill="#9C2E74" opacity=".7"/><path d="M0 98 Q40 78 82 98 T120 96 V120 H0Z" fill="#E14FA0" opacity=".6"/><path d="M0 110 Q40 96 82 110 T120 108 V120 H0Z" fill="#FF8FCB" opacity=".5"/>`),
};
const GROUP_THEME_IDS = Object.keys(GROUP_THEMES);
export const GROUP_THEME_LIST = GROUP_THEMES;
export const GROUP_THEME_ID_LIST = GROUP_THEME_IDS;
export const DEFAULT_GROUP_THEME = 'ocean';

// The cover scene for a group: a known theme id, else (backward-compat) a gradient
// from a stored hex colour, else the default cover.
function gradientFor(g) {
  const c = g.color;
  if (c && GROUP_THEMES[c]) return GROUP_THEMES[c];
  if (c && /^#/.test(c)) return `linear-gradient(135deg,${c} 0%,${c} 100%)`;
  return GROUP_THEMES[DEFAULT_GROUP_THEME];
}
// Keep groupColor for the odd caller that still wants a solid tint (avatars etc.).
const groupColor = (g) => (g.color && /^#/.test(g.color) ? g.color : DEFAULT_GROUP_COLOR_HEX);
const DEFAULT_GROUP_COLOR_HEX = '#1E3A5F';

// Background CSS for the cover-hero layer: the photo (cover-fit) if set, else the
// group's theme scene. A dark scrim layer sits on top so overlaid text stays legible.
// Uses the `background` shorthand (not background-image) because theme values carry
// their own position/size (center/cover) which are only valid in the shorthand.
function coverBgStyle(g) {
  if (g.photo) return `background:linear-gradient(180deg,rgba(0,0,0,.15),rgba(0,0,0,.55)),center/cover no-repeat url('${g.photo}');`;
  return `background:linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.35)),${gradientFor(g)};`;
}

// Paint a cover background layer `el` for group `g`. Direct splits use an avatar
// collage; real groups use their photo or theme scene.
function paintCover(el, g) {
  if (g.direct) {
    el.style.cssText = 'background:var(--bg-2);';
    el.innerHTML = `${collageMarkup(g)}<span class="cover-scrim"></span>`;
    return;
  }
  el.style.cssText = coverBgStyle(g);
  el.innerHTML = '';
}

// Compact cover background (no scrim) for tiny chips/thumbnails elsewhere (e.g. the
// add-expense "Split with" groups strip): the photo cover-fit, else the theme scene.
export function groupCoverBg(g) {
  if (!g) return `background:${GROUP_THEMES[DEFAULT_GROUP_THEME]}`;
  if (g.photo) return `background:center/cover no-repeat url('${g.photo}')`;
  return `background:${gradientFor(g)}`;
}

// Avatar-collage cover for a direct split: a tiled grid of member avatars (photo or
// coloured initial). Layout adapts to the count (1, 2, 3, or 4+ with a "+N" tile).
// Returns the inner HTML for a `.avatar-collage` container.
function collageMarkup(g) {
  const members = g.members || [];
  const cell = (m, extraCls = '') => {
    if (m && m.avatar) return `<span class="ac-cell${extraCls ? ' ' + extraCls : ''}"><img src="${m.avatar}" alt="" referrerpolicy="no-referrer"/></span>`;
    const name = m ? m.name : '?';
    return `<span class="ac-cell${extraCls ? ' ' + extraCls : ''}" style="background:${avatarColor(m ? m.id : 'x')}">${(name || '?').charAt(0).toUpperCase()}</span>`;
  };
  const n = members.length;
  let cells;
  if (n <= 4) {
    cells = members.map((m) => cell(m)).join('');
  } else {
    // Show the first 3, then a "+N" tile for the rest.
    cells = members.slice(0, 3).map((m) => cell(m)).join('') + `<span class="ac-cell ac-more">+${n - 3}</span>`;
  }
  return `<div class="avatar-collage ac-n${Math.min(n, 4)}">${cells}</div>`;
}

// Compact thumbnail (popover tiles): direct split -> avatar collage; else cropped
// photo or the theme scene.
export function thumbMarkup(g) {
  if (g.direct) return `<span class="gt-ico gt-thumb has-collage">${collageMarkup(g)}</span>`;
  if (g.photo) return `<span class="gt-ico gt-thumb has-photo"><img class="gt-photo" src="${g.photo}" alt="" referrerpolicy="no-referrer" decoding="async"/></span>`;
  return `<span class="gt-ico gt-thumb" style="background:${gradientFor(g)}"></span>`;
}

function memberName(group, userId) {
  const m = group.members.find((x) => x.id === userId);
  return m ? m.name : 'Member';
}

// Colored initial-circle palette for avatar fallbacks (no photo). Deterministic
// per user id so a person keeps the same color across expenses.
const AVATAR_COLORS = ['#1E3A5F', '#1A6B3A', '#7D3C98', '#C0392B', '#D35400', '#0E6655', '#2874A6', '#B7950B', '#CA6F1E', '#5B2C6F'];
function avatarColor(userId) {
  const s = String(userId);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

// Render a member's avatar (photo if available, else a colored initial circle).
// `extraClass` lets callers size it (e.g. the expense-tile icon slot).
export function memberAvatar(group, userId, extraClass = '') {
  const m = group.members.find((x) => x.id === userId);
  const name = m ? m.name : 'Member';
  const cls = `member-avatar${extraClass ? ' ' + extraClass : ''}`;
  if (m && m.avatar) return `<span class="${cls}"><img src="${m.avatar}" alt="" referrerpolicy="no-referrer" decoding="async"/></span>`;
  return `<span class="${cls}" style="background:${avatarColor(userId)}">${(name || '?').charAt(0).toUpperCase()}</span>`;
}

// Splits belonging to a given expense.
const splitsFor = (expId) => state.mySplits.filter((s) => s.expense_id === expId);

// Build the invite link + friendly share text for a group. The link carries the
// invite code as ?join=CODE; opening it (when signed in) auto-joins the group.
function buildInvite(g) {
  const base = new URL(import.meta.env.BASE_URL, window.location.origin).href.replace(/\/$/, '');
  const url = `${base}/?join=${encodeURIComponent(g.invite_code)}`;
  const text = `Join my expense group "${g.name}" on Expense Tracker. Tap the link to join, or use code ${g.invite_code}.`;
  return { url, text };
}

// Ask to settle `amount` with `payeeId` in one popup (Pay now using UPI · Mark as settled · Cancel). The UPI
// button is offered when the payee has a UPI id. Resolves { confirmed, pay }.
function askSettle(group, payeeId, amount, { note = '', hint = '' } = {}) {
  const payee = group?.members.find((m) => m.id === payeeId);
  const link = payee?.upi ? buildUpiLink({ pa: payee.upi, pn: payee.name, amount, note }) : null;
  return settleSheet({
    amount: fmt(amount),
    name: payee ? payee.name : 'them',
    avatar: payee ? memberAvatar(group, payeeId, 'ss-av-img') : '',
    upi: link ? payee.upi : '',
    link,
    hint,
  });
}

// Settle a single expense share through the one settle popup, then mark it done. Returns true if it
// actually settled, so callers can close a modal / re-render only on success.
// Exported so the main transaction list can reuse the same flow.
export async function confirmAndSettleShare(splitId) {
  const split = state.mySplits.find((s) => s.id === splitId);
  if (!split) return false;
  const exp = state.groupExpenses.find((e) => e.id === split.expense_id);
  const g = exp && state.groups.find((x) => x.id === exp.group_id);
  const title = exp?.description || 'Group expense';
  if (g && !perShareSettleAllowed(g)) {
    toastError(g.retired ? 'This group is retired — reactivate it to make changes.' : 'This group uses simplified debts — settle from the “You owe” card.');
    return false;
  }
  // Note: "<group>: <expense title>" so the payer sees what it's for.
  const { confirmed, pay } = await askSettle(g, exp?.payer_id, Number(split.share_amount), { note: `${g ? g.name + ': ' : ''}${title}`, hint: `For “${title}”` });
  if (!confirmed) return false;
  await markShareDone(splitId, pay);
  return true;
}

// "Wed, 5 Feb · 3:42 pm" — friendly spent-on date plus the time it was spent (older expenses
// without one show when they were recorded).
function dateTimeLabel(spentOn, createdAt, spentAt) {
  const label = friendlyDate(spentOn);
  const ms = createdAt ? new Date(createdAt).getTime() : null;
  const time = format12(effectiveTime(spentAt, Number.isNaN(ms) ? null : ms));
  return time ? `${label} · ${time}` : label;
}

// Which group tab is showing in the popover: 'active' | 'retired'.
let groupTab = 'active';

// Which pane of the group DETAIL screen is showing: 'expenses' | 'chat'.
let gdTab = 'expenses';
let oweSettleBusy = false; // a You-owe settle is running (double-tap guard)
// Groups whose messages we've already lazy-loaded (so re-opening the chat tab
// doesn't refetch on every switch; realtime keeps them fresh after the first load).
const messagesLoaded = new Set();
// In-flight prefetch promise per group, so a group open + an immediate Chat-tab tap
// share one fetch instead of racing into two.
const chatLoading = new Map();

function renderGroupList() {
  // First cloud load still in flight: shimmering tiles instead of a misleading empty state.
  if (state.booting && !state.groups.length) {
    $('grpPaneActive').innerHTML = skelGroupTiles();
    $('grpPaneRetired').innerHTML = '';
    return;
  }
  // Direct-split containers are not real groups — they're listed separately below.
  const realGroups = state.groups.filter((g) => !g.direct);
  const active = realGroups.filter((g) => !g.retired);
  const retired = realGroups.filter((g) => g.retired);
  // Direct splits the user is part of that actually have expenses (skip empty ones).
  const directSplits = state.groups.filter((g) => g.direct && state.groupExpenses.some((e) => e.group_id === g.id));

  // Show the Retired tab only when some exist; if the retired tab is selected
  // but nothing's left retired, fall back to active.
  const retiredTab = $('grpTabs').querySelector('[data-tab="retired"]');
  retiredTab.style.display = retired.length ? '' : 'none';
  if (groupTab === 'retired' && !retired.length) groupTab = 'active';
  syncGroupTab();

  // Empty state: no real groups and no shared splits — show it in the active pane, clear retired.
  if (realGroups.length === 0 && !directSplits.length) {
    $('grpPaneActive').innerHTML = '<div class="empty"><span>👥</span>No groups yet.<br>Create one, or split an expense with friends.</div>';
    $('grpPaneRetired').innerHTML = '';
    return;
  }

  // Active pane: active groups + the "Shared splits" section (direct splits with friends).
  // Shared splits live on Active only — they aren't retired, so they'd otherwise leak into
  // the Retired pane (which should show retired groups only).
  const activeTiles = active.length ? `<div class="group-tiles">${active.map(groupTile).join('')}</div>` : '';
  const sharedBlock = directSplits.length
    ? `<p class="section-title shared-splits-title">Shared splits</p><div class="group-tiles">${directSplits.map(groupTile).join('')}</div>`
    : '';
  $('grpPaneActive').innerHTML = activeTiles + sharedBlock;

  // Retired pane: retired groups only.
  $('grpPaneRetired').innerHTML = retired.length
    ? `<div class="group-tiles">${retired.map(groupTile).join('')}</div>`
    : '<div class="empty"><span>👥</span>No groups here.</div>';
}

// Paint the current tab selection: tab .on/aria state + slide the pane track.
function syncGroupTab() {
  $('grpTabs').querySelectorAll('.grp-tab').forEach((t) => {
    const on = t.dataset.tab === groupTab;
    t.classList.toggle('on', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('grpPanes').classList.toggle('show-retired', groupTab === 'retired');
}

// Switch tabs (from a click or a swipe). No-ops toward Retired when none exist.
function setGroupTab(tab) {
  if (tab === groupTab) return;
  if (tab === 'retired' && !state.groups.some((g) => !g.direct && g.retired)) return;
  groupTab = tab;
  syncGroupTab();
}

// Name markup that keeps a trailing "+N" visible while the name itself truncates in
// the middle (e.g. "Jagannath Ad… +2"). The name span shrinks/ellipsises; +N is fixed.
function nameHtml(g) {
  const { name, extra } = directNameParts(g);
  return `<span class="dsp-name">${name}</span>${extra ? `<span class="dsp-extra">+${extra}</span>` : ''}`;
}

// A compact group tile: just the icon + truncated name, with a small label badge
// on the icon showing whether MY balance in the group is clear or outstanding.
function groupTile(g) {
  const hasExpenses = state.groupExpenses.some((e) => e.group_id === g.id);
  const settled = owedByUserInGroup(g.id).total === 0 && owedToUserInGroup(g.id).total === 0;
  // No flag on an empty group — "Settled" would be misleading when there's nothing.
  const flag = !hasExpenses ? '' : `<span class="gt-flag ${settled ? 'is-settled' : 'is-owed'}">${settled ? 'Settled' : 'Due'}</span>`;
  return `<button class="group-tile${g.retired ? ' retired' : ''}" data-group="${g.id}">
      <span class="gt-ico-wrap">
        ${thumbMarkup(g)}
        ${flag}
      </span>
      <span class="gt-name">${nameHtml(g)}</span>
    </button>`;
}

// Group cover editor — pick a cover design, or upload a photo. Any member.
let giSelTheme = DEFAULT_GROUP_THEME;
let giPhotoFile = null; // pending upload
let giPhotoPreview = null; // object URL, or existing g.photo

function renderIconModal() {
  $('giconSwatches').innerHTML = GROUP_THEME_IDS.map((id) => `<div class="theme-swatch${id === giSelTheme && !giPhotoPreview ? ' on' : ''}" data-theme="${id}" style="background:${GROUP_THEMES[id]}"></div>`).join('');
  const prev = $('giconPreview');
  if (giPhotoPreview) {
    prev.style.background = `center/cover no-repeat url('${giPhotoPreview}')`;
  } else {
    prev.style.background = GROUP_THEMES[giSelTheme] || GROUP_THEMES[DEFAULT_GROUP_THEME];
  }
  prev.innerHTML = '';
}

function openGroupIconModal() {
  const g = state.groups.find((x) => x.id === state.openGroupId);
  if (!g) return;
  giSelTheme = g.color && GROUP_THEMES[g.color] ? g.color : DEFAULT_GROUP_THEME;
  giPhotoFile = null;
  giPhotoPreview = g.photo || null;
  $('gsettName').value = g.name; // prefill for rename
  renderIconModal();
  $('groupIconModal').classList.add('open');
}

// Build one group-expense row: payer avatar, description, amount + time on the right. Tapping the row
// expands its details in place (who paid, your share, the split breakdown, Settle / Edit / Delete).
// What shows under the description (category / payment / paid-by) is chosen in the Filter sheet.
// Settle context for a group (simplified? who owes nothing overall?) — see simplifiedSettle.js.
function settleCtxFor(g) {
  const exps = state.groupExpenses.filter((x) => x.group_id === g.id);
  const ids = new Set(exps.map((x) => x.id));
  return settleContext(g, exps, state.mySplits.filter((s) => ids.has(s.expense_id)), state.settlements.filter((t) => t.group_id === g.id));
}

function renderExpenseTile(e, g, ctx = settleCtxFor(g)) {
  const me = state.user?.id;
  const mine = splitsFor(e.id).find((s) => s.debtor_id === me);
  const iPaid = e.payer_id === me;
  const readOnly = !!g.retired; // retired group: no settle / edit / delete
  const owes = mine && !iPaid && Number(mine.share_amount) > 0;
  // Settled = stored 'done', or (simplified group) the debtor owes nothing overall.
  const settledShare = (sp) => shareSettled(sp, e.payer_id, ctx);
  const mineOpen = owes && !settledShare(mine);
  const pendingOthers = iPaid ? splitsFor(e.id).filter((s) => s.debtor_id !== me && !settledShare(s)).length : 0;
  // Row tone = what you have to do: red you owe · amber waiting on others · none when nothing is pending.
  let dot = '';
  if (owes) dot = mineOpen ? 'owe' : '';
  else if (iPaid && splitsFor(e.id).some((s) => s.debtor_id !== me)) dot = pendingOthers > 0 ? 'wait' : '';
  const who = iPaid ? 'You' : memberName(g, e.payer_id);
  const ems = e.created_at ? new Date(e.created_at).getTime() : null;
  const when = format12(effectiveTime(e.spent_at, Number.isNaN(ems) ? null : ems)); // time only — the day header has the date
  // Payer sees how they paid; a debtor sees only their own settlement method.
  const payMethod = iPaid ? e.pay : mine && mine.pay;
  const cat = catByName(e.category);
  const show = rowShow();
  const sub = [show.who ? `${who} paid` : '', show.cat ? cat.n : '', show.pay && payMethod ? payMethod : ''].filter(Boolean).join(' · ');

  const manage = canManageExpense(e, me); // the payer or whoever logged it
  const editBtn = !readOnly && manage ? `<button class="icon-btn gedit" data-gid="${e.id}" title="Edit" aria-label="Edit">${icon.edit({ size: 17 })}</button>` : '';
  const delBtn = !readOnly && manage && !expenseHasPayment(e.id) ? `<button class="icon-btn gdel" data-gid="${e.id}" title="Delete" aria-label="Delete">${icon.trash({ size: 17 })}</button>` : '';
  // The green ✓ lives in the swipe tray (swipe the row either way) — same as the main page.
  // Not in simplified groups: there you settle from the "You owe" card only.
  const canSettle = perShareSettleAllowed(g) && mineOpen;
  const traySettle = canSettle ? `<button class="icon-btn settle" data-settle="${mine.id}" title="Mark my share done" aria-label="Settle">${icon.check({ size: 17 })}</button>` : '';
  const settleBtn = canSettle ? `<button class="ge-settle-btn" data-settle="${mine.id}">Settle your share ${fmt(mine.share_amount)}</button>` : '';

  // ---- expanded details: who paid, and who owes them what ----
  const others = splitsFor(e.id).filter((sp) => sp.debtor_id !== e.payer_id && (iPaid || sp.debtor_id === me));
  const people = morePeople({
    av: (uid) => memberAvatar(g, uid, 'more-av'),
    payer: { id: e.payer_id, name: iPaid ? 'You' : who },
    addedBy: addedOnBehalf(e) ? (e.created_by === me ? 'You' : memberName(g, e.created_by)) : null,
    total: e.amount,
    shares: others.map((sp) => ({
      uid: sp.debtor_id,
      name: sp.debtor_id === me ? 'You' : memberName(g, sp.debtor_id),
      amt: sp.share_amount,
      done: settledShare(sp),
      you: sp.debtor_id === me,
      sub: sp.debtor_id === me ? 'you owe' : iPaid ? 'owes you' : 'owes',
    })),
  });
  const acts = editBtn || delBtn ? `<div class="more-acts">${editBtn ? `<button class="more-btn gedit" data-gid="${e.id}" aria-label="Edit" title="Edit">${icon.edit({ size: 18 })}</button>` : ''}${delBtn ? `<button class="more-btn danger gdel" data-gid="${e.id}" aria-label="Delete" title="Delete">${icon.trash({ size: 18 })}</button>` : ''}</div>` : '';

  const tag = roleTag(owes ? (mineOpen ? 'owe' : 'settled') : iPaid && splitsFor(e.id).some((sp) => sp.debtor_id !== me) ? 'paid' : '');
  const rowClass = `txn ge-row expandable${iPaid ? ' ge-paid' : mineOpen ? ' ge-owe' : ''}${dot ? ' tone-' + dot : ''}`;
  return `<div class="${rowClass}" data-exp-id="${e.id}" role="button" tabindex="0" aria-expanded="false">
    ${memberAvatar(g, e.payer_id, 'ge-avatar')}
    <div class="txn-info">
      <div class="txn-desc">${esc(e.description || 'Expense')}</div>
      ${sub ? `<div class="txn-meta">${esc(sub)}</div>` : ''}
    </div>
    <div class="txn-right"><div class="txn-amt ge-amt">${fmt(e.amount)}</div><div class="txn-tm">${tag}${when || ''}</div></div>
    <div class="ge-btns">${traySettle}${editBtn}${delBtn}</div>
    <div class="txn-more"><div class="txn-more-in">${moreTop(`${cat.e} ${esc(cat.n)}`, payMethod ? esc(payMethod) : '')}${people}${settleBtn}${acts}</div></div>
  </div>`;
}

// The top bar floats transparent over the cover, then turns solid as the page scrolls so
// the name and buttons stay legible over the list. Progress 0→1 runs over the distance
// the cover takes to scroll away; the bg fades continuously (--bar-p) and the white→ink
// colour flip happens once past the midpoint (.scrolled). In chat the cover is hidden,
// so the bar is always solid.
function updateGroupTopbar() {
  const bar = $('groupTopBar');
  const hero = $('groupHero');
  if (!bar || !hero) return;
  let p = 1;
  if (!$('groups').classList.contains('chat-active')) {
    const dist = Math.max(1, hero.offsetHeight - bar.offsetHeight);
    p = Math.min(1, Math.max(0, (window.scrollY || document.documentElement.scrollTop || 0) / dist));
  }
  bar.style.setProperty('--bar-p', p.toFixed(3));
  bar.classList.toggle('scrolled', p > 0.6);
}

// Fit the group name between the back and gear buttons. Names are capped at 40 chars:
// short names stay on one line and step down in size; long ones wrap to two lines at a
// smaller size so the whole name stays readable (CSS ellipsis is only a last backstop).
function fitGroupTitle(name) {
  const el = $('groupDetailTitle');
  const n = [...name].length;
  const wrap = n > 24;
  el.classList.toggle('wrap', wrap);
  el.style.fontSize = `${n <= 16 ? 17 : n <= 24 ? 15 : 13}px`;
}

// Hero amount: big rupees, with the currency mark and paise set smaller/lighter so the
// figure reads as a refined number rather than a wall of digits. Size steps down for
// very large totals so it always fits the card.
function heroAmountHtml(v) {
  const s = fmt(v);
  const px = s.length <= 10 ? 40 : s.length <= 13 ? 34 : 28;
  $('groupHeroTotal').style.fontSize = `${px}px`;
  return heroDigits(v);
}
// Just the figure markup (no sizing) — the count-up re-renders this every frame.
function heroDigits(v) {
  const s = fmt(v);
  const m = s.match(/^(\D+)([\d,]+)(\.\d+)$/);
  return m ? `<span class="gh-cur">${m[1]}</span>${m[2]}<span class="gh-dec">${m[3]}</span>` : s;
}

function renderGroupDetail() {
  const g = state.groups.find((x) => x.id === state.openGroupId);
  if (!g) {
    // Group no longer available — go home and reopen the list popover.
    state.openGroupId = null;
    $('groups').classList.remove('active');
    $('home').classList.add('active');
    return;
  }
  $('groups').classList.remove('skeleton-mode'); // real data has arrived
  // Cover hero: background (photo/gradient) with the name + members overlaid.
  paintCover($('groupCover'), g);
  $('groupDetailTitle').textContent = groupDisplayName(g);
  $('groupDetailTitle').title = groupDisplayName(g);
  fitGroupTitle(groupDisplayName(g));
  $('groupGearBtn').innerHTML = icon.gear({ size: 20 });
  updateGroupTopbar();
  const memCount = g.members.length;
  $('groupMemberCount').innerHTML = `${icon.users({ size: 13 })} ${memCount} member${memCount === 1 ? '' : 's'}`;
  // Avatar stack to the right of the members button: cap at 5, then +N for the rest.
  const shown = g.members.slice(0, 5);
  const extra = g.members.length - shown.length;
  $('groupHeroAvatars').innerHTML =
    shown.map((m) => memberAvatar(g, m.id, 'hero-av')).join('') + (extra > 0 ? `<span class="hero-av hero-av-more">+${extra}</span>` : '');
  // Tapping the stack fans out every member (not just the 5 + N shown here).
  setCrew(
    `${memCount} member${memCount === 1 ? '' : 's'}`,
    g.members
      .map((m, i) => {
        const me = state.user && m.id === state.user.id;
        const first = String(m.name || 'Member').trim().split(/\s+/)[0];
        return `<div class="crew-m" style="--i:${Math.min(i, 14)}">${memberAvatar(g, m.id, 'crew-av')}<span class="crew-n">${esc(me ? 'You' : first)}</span></div>`;
      })
      .join(''),
  );

  // Retired (read-only) group: show a banner and hide the add-expense FAB.
  if (g.retired) {
    $('groupRetiredBanner').innerHTML = `<div class="retired-banner">${icon.archive({ size: 16 })}<span>This group is retired — read-only. Reactivate it to add expenses or settle.</span></div>`;
  } else {
    $('groupRetiredBanner').innerHTML = '';
  }
  // The add-expense FAB shows only on the Expenses pane of an active group. Hide it
  // on a retired group AND whenever the Chat pane is showing — this render can re-run
  // on a background data sync (e.g. after the app is resumed) while chat is open, so
  // it must respect the current tab or the FAB reappears floating over the chat.
  $('groupAddBtn').closest('.fab').style.display = g.retired || gdTab === 'chat' ? 'none' : '';

  // Pending-action nudge: if you haven't added a UPI ID, group members can't pay
  // you back in one tap. Tapping the banner opens your profile.
  if (pendingProfileActions() > 0) {
    $('groupPendingBanner').innerHTML = `<button class="pending-banner pending-banner-btn" id="groupPendingBtn">Add your UPI ID so members can pay you back — 1 pending action.</button>`;
    const b = $('groupPendingBtn');
    if (b) b.onclick = () => openProfileEdit();
  } else {
    $('groupPendingBanner').innerHTML = '';
  }

  // Your total share of this group (every split of yours, settled or not — your part of
  // what you spent plus everything you owe). Shown as the hero card's centerpiece.
  const heroTotal = totalShareInGroup(g.id);
  heroAmountHtml(heroTotal); // size the figure for its final width, then roll up to it
  countTo($('groupHeroTotal'), `hero:${g.id}`, heroTotal, heroDigits);

  // "You owe" summary: per-creditor totals with a one-tap settle-all button.
  // A retired group shows the amounts but no Settle button (read-only).
  const owe = owedByUserInGroup(g.id);
  if (owe.total > 0) {
    const rows = owe.byPayer
      .map((o) => {
        const name = memberName(g, o.payerId);
        const settleBtn = g.retired ? '' : `<button class="owe-settle" data-payer="${o.payerId}">Settle</button>`;
        return `<div class="bal-row">
          ${memberAvatar(g, o.payerId, 'bal-av')}
          <span class="bal-name">${esc(name)}</span>
          <span class="bal-amt">${fmt(o.amount)}</span>
          ${settleBtn}
        </div>`;
      })
      .join('');
    const n = owe.byPayer.length;
    $('groupOwe').innerHTML = `
      <div class="bal-card owe" style="--i:0">
        <div class="bal-head">
          <span class="bal-kicker"><b aria-hidden="true">↙</b>You owe${g.simplifyDebts ? ' <span class="simplified-tag">simplified</span>' : ''}</span>
          <span class="bal-total"></span>
          <small>to ${n} ${n === 1 ? 'person' : 'people'}</small>
        </div>
        ${rows}
      </div>`;
    countTo($('groupOwe').querySelector('.bal-total'), `owe:${g.id}`, owe.total, fmt);
  } else {
    $('groupOwe').innerHTML = '';
  }

  // Most recent first. spent_on is date-only (ties on the same day), so break ties
  // by created_at — the actual record time — newest at the top.
  const exps = state.groupExpenses
    .filter((e) => e.group_id === g.id)
    .slice()
    .sort((a, b) => {
      const ts = (e) => spentTs(e.spent_on, e.spent_at, e.created_at ? new Date(e.created_at).getTime() : null);
      return new Date(b.spent_on) - new Date(a.spent_on) || ts(b) - ts(a);
    });

  // "Owed to you" summary: who still owes the current user, per person.
  const owedTo = owedToUserInGroup(g.id);
  if (owedTo.total > 0) {
    const rows = owedTo.byDebtor
      .map((o) => `<div class="bal-row">${memberAvatar(g, o.debtorId, 'bal-av')}<span class="bal-name">${esc(memberName(g, o.debtorId))}</span><span class="bal-amt">${fmt(o.amount)}</span></div>`)
      .join('');
    const n = owedTo.byDebtor.length;
    $('groupOwedTo').innerHTML = `
      <div class="bal-card owed" style="--i:1">
        <div class="bal-head">
          <span class="bal-kicker"><b aria-hidden="true">↗</b>Owed to you</span>
          <span class="bal-total"></span>
          <small>from ${n} ${n === 1 ? 'person' : 'people'}</small>
        </div>
        ${rows}
      </div>`;
    countTo($('groupOwedTo').querySelector('.bal-total'), `owed:${g.id}`, owedTo.total, fmt);
  } else {
    $('groupOwedTo').innerHTML = '';
  }

  // (Members now live in the cover hero — rendered above.)

  // Expense list, grouped by day with collapsible date headers (like the home
  // list). `exps` is already newest-first, so iterating preserves date order.
  if (!exps.length) {
    $('groupExpenseList').innerHTML = '<div class="empty"><span>🧾</span>No group expenses yet.</div>';
  } else {
    const byDate = [];
    const seen = {};
    exps.forEach((e) => {
      if (!seen[e.spent_on]) {
        seen[e.spent_on] = [];
        byDate.push({ date: e.spent_on, items: seen[e.spent_on] });
      }
      seen[e.spent_on].push(e);
    });
    const wasOpen = openKeys($('groupExpenseList'));
    const ctx = settleCtxFor(g); // once per render, shared by every tile + day total
    $('groupExpenseList').innerHTML = byDate
      .map((grp, gi) => {
        const isCollapsed = groupCollapsed.has(grp.date);
        // Day total = the current user's own share of that day's expenses, matching
        // the home list: a share you paid or already settled counts; a share you
        // still owe (pending) is excluded until settled. Never the full expense.
        const dayTotal = grp.items.reduce((s, e) => {
          const mine = splitsFor(e.id).find((sp) => sp.debtor_id === state.user?.id);
          if (!mine) return s;
          if (!shareSettled(mine, e.payer_id, ctx)) return s; // owed but not yet settled
          return s + Number(mine.share_amount);
        }, 0);
        const tiles = grp.items.map((e) => renderExpenseTile(e, g, ctx)).join('');
        return `<div class="date-group" data-date="${grp.date}" style="--i:${Math.min(gi + 2, 8)}">
          <div class="date-header">
            <div class="date-header-left">
              <span class="chevron${isCollapsed ? '' : ' open'}">▼</span>
              <span class="date-label">${friendlyDate(grp.date)}</span>
              <span class="date-count">${grp.items.length}</span>
            </div>
            <span class="date-total">${fmt(dayTotal)}</span>
          </div>
          <div class="date-entries ge-entries${isCollapsed ? ' collapsed' : ''}">${tiles}</div>
        </div>`;
      })
      .join('');
    restoreOpen($('groupExpenseList'), wasOpen);
    enhanceSwipe($('groupExpenseList'));
  }

  // If we arrived here focused on a specific expense (tapped from the main list),
  // scroll it into view and flash a highlight, then clear the focus.
  if (state.focusGroupExpId) {
    const target = $('groupExpenseList').querySelector(`[data-exp-id="${state.focusGroupExpId}"]`);
    state.focusGroupExpId = null;
    if (target) {
      // Expand its date group if collapsed, else it can't scroll into view.
      const grp = target.closest('.date-group');
      if (grp && groupCollapsed.has(grp.dataset.date)) {
        groupCollapsed.delete(grp.dataset.date);
        grp.querySelector('.date-entries').classList.remove('collapsed');
        grp.querySelector('.chevron').classList.add('open');
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toggleRow(target, true); // arrived from the home list: open its details
      target.classList.add('ge-flash');
      setTimeout(() => target.classList.remove('ge-flash'), 1600);
    }
  }

  // Reflect the chat state on the tab strip. applyGdTab shows the right pane and
  // (when chat) re-renders messages; on an expense-driven reload it just refreshes
  // the badge and keeps the current pane.
  renderChatUnread();
  if ($('groupHero').classList.contains('shuttering')) return; // tab switch is mid-animation; it owns the layout
  if (gdTab === 'chat') {
    // Keep the panes + flush-bottom class consistent on a background re-render.
    $('gdPaneExpenses').hidden = true;
    $('gdPaneChat').hidden = false;
    setChatActive(true);
    renderGroupChat(g);
  } else {
    $('gdPaneExpenses').hidden = false;
    $('gdPaneChat').hidden = true;
    setChatActive(false);
  }
}

// Per-message stamp: just the clock time ("14:32"). No date/"Yesterday" — the
// bubble carries only the time; day context lives in the timeline flow, not each token.
function chatTime(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// A centered "New messages" divider inserted before the first message the viewer
// hasn't seen yet, so opening a chat lands them on where they left off.
function chatUnreadDivider() {
  const wrap = document.createElement('div');
  wrap.className = 'chat-unread-div';
  const chip = document.createElement('span');
  chip.textContent = 'New messages';
  wrap.appendChild(chip);
  return wrap;
}

// A centred day chip ("Today", "Yesterday", "Sat, 19 Dec") where the day changes.
function chatDayChip(iso) {
  const wrap = document.createElement('div');
  wrap.className = 'chat-day';
  const chip = document.createElement('span');
  chip.textContent = friendlyDate(localDay(iso));
  wrap.appendChild(chip);
  return wrap;
}

// The little delivery marker at the end of one of OUR bubbles: ring (sending) → tick (sent) → ! (failed).
function chatStateIcon(status) {
  if (status === 'failed') return '<span class="chat-st failed" aria-label="Not sent">!</span>';
  if (status === 'sending') return '<span class="chat-st sending" aria-label="Sending"></span>';
  return `<span class="chat-st sent" aria-label="Sent">${icon.check({ size: 12 })}</span>`;
}
const CHAT_FAIL = '<button type="button" data-act="retry">Retry</button><span>·</span><button type="button" data-act="del">Delete</button>';

// Build one chat bubble as a DOM node (textContent-safe for user input). `start` / `end` say where the
// message sits in a run from one sender: the name shows on the first, the avatar on the last, and the
// corners between them tighten so a run reads as one stack.
function chatBubble(g, msg, { start, end }) {
  const mine = msg.sender_id === state.user?.id;
  const status = mine ? msg._status || 'sent' : '';
  const wrap = document.createElement('div');
  wrap.className = `chat-row ${mine ? 'mine' : 'theirs'}${start ? ' grp-start' : ''}${end ? ' grp-end' : ''}${status ? ' st-' + status : ''}`;
  wrap.dataset.sender = msg.sender_id;
  if (msg.id) wrap.dataset.mid = msg.id; // identity for de-dup (optimistic send vs. echo)
  if (!mine && end) {
    const av = document.createElement('span');
    av.innerHTML = memberAvatar(g, msg.sender_id, 'chat-av');
    wrap.appendChild(av.firstElementChild);
    wrap.classList.add('has-av');
  }
  const col = document.createElement('div');
  col.className = 'chat-col';
  if (start && !mine) {
    const nm = document.createElement('span');
    nm.className = 'chat-sender';
    nm.style.color = `hsl(${hueOf(msg.sender_id)} 42% 36%)`;
    nm.textContent = memberName(g, msg.sender_id);
    col.appendChild(nm);
  }
  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';
  const txt = document.createElement('span');
  txt.className = 'chat-text';
  txt.textContent = msg.body;
  const meta = document.createElement('span');
  meta.className = 'chat-meta';
  meta.innerHTML = `<span class="chat-time">${chatTime(msg.created_at)}</span>${mine ? chatStateIcon(status) : ''}`;
  bubble.appendChild(txt);
  bubble.appendChild(meta);
  col.appendChild(bubble);
  if (status === 'failed') {
    const f = document.createElement('div');
    f.className = 'chat-fail';
    f.innerHTML = 'Not sent · ' + CHAT_FAIL;
    col.appendChild(f);
  }
  wrap.appendChild(col);
  return wrap;
}

// Render the whole chat message list for the open group into #chatMessages. Groups
// consecutive-by-sender (only the first shows meta). `unread` is how many trailing
// messages the viewer hasn't seen: when > 0 we mark that boundary and scroll to it;
// otherwise we scroll all the way to the bottom.
function renderGroupChat(g, unread = 0) {
  const box = $('chatMessages');
  const msgs = state.groupMessages[g.id] || [];
  box.innerHTML = '';
  if (!msgs.length) {
    box.innerHTML = `<div class="empty chat-empty"><span class="chat-empty-ico">${icon.chat({ size: 30 })}</span>No messages yet. Say hello!</div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  // We cap the backfill at MESSAGE_PAGE (50); once we hit that many, older history
  // exists beyond what's shown — a subtle top hint keeps that honest.
  if (msgs.length >= 50) {
    const hint = document.createElement('div');
    hint.className = 'chat-start';
    hint.textContent = 'Showing recent messages';
    frag.appendChild(hint);
  }
  // The first unseen message is the Nth-from-last, where N = unread count.
  const firstUnseen = unread > 0 ? Math.max(0, msgs.length - unread) : -1;
  let unreadMark = null;
  layoutMessages(msgs, { breakAt: firstUnseen }).forEach((o, i) => {
    if (o.newDay) frag.appendChild(chatDayChip(o.msg.created_at));
    if (i === firstUnseen) {
      unreadMark = chatUnreadDivider();
      frag.appendChild(unreadMark);
    }
    frag.appendChild(chatBubble(g, o.msg, o));
  });
  box.appendChild(frag);
  // Land on the first unseen message if there is one, else at the very bottom.
  if (unreadMark) box.scrollTop = unreadMark.offsetTop - 8;
  else box.scrollTop = box.scrollHeight;
  updateJumpBtn();
}

// Append one message to the open chat (our own instant echo, or a live arrival), extending the run
// above it when it's the same sender. Our own messages always scroll into view; others only when
// you're already near the bottom — otherwise the jump button counts them.
function appendChatMessage(g, msg) {
  const box = $('chatMessages');
  if (msg.id && box.querySelector(`[data-mid="${msg.id}"]`)) return; // already shown
  const empty = box.querySelector('.empty');
  if (empty) box.innerHTML = '';
  const list = state.groupMessages[g.id] || [];
  const at = list.indexOf(msg);
  const f = nextFlags(at > 0 ? list[at - 1] : null, msg);
  if (f.newDay) box.appendChild(chatDayChip(msg.created_at));
  const last = box.lastElementChild;
  if (!f.start && last?.classList.contains('chat-row')) {
    // The previous bubble is no longer the end of its run: tighten its corners, hand the avatar on.
    last.classList.remove('grp-end', 'has-av');
    last.querySelector('.chat-av')?.remove();
  }
  const node = chatBubble(g, msg, { start: f.start, end: true });
  const mine = msg.sender_id === state.user?.id;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  node.classList.add('chat-enter');
  box.appendChild(node);
  requestAnimationFrame(() => node.classList.remove('chat-enter'));
  if (mine || nearBottom) box.scrollTop = box.scrollHeight;
  else bumpJump();
}

// A message of ours changed delivery state (sending → sent / failed) or was discarded.
function updateChatStatus(msg) {
  const g = state.groups.find((x) => x.id === msg.group_id);
  if (!g || msg.group_id !== state.openGroupId) return;
  if (msg._status === 'discarded') {
    renderGroupChat(g); // rare: re-lay the thread so the neighbours' corners are right
    return;
  }
  const row = $('chatMessages').querySelector(`[data-mid="${msg.id}"]`);
  if (!row) return;
  row.classList.remove('st-sending', 'st-sent', 'st-failed');
  row.classList.add('st-' + msg._status);
  row.querySelector('.chat-st')?.replaceWith(Object.assign(document.createElement('span'), { innerHTML: chatStateIcon(msg._status) }).firstElementChild);
  const col = row.querySelector('.chat-col');
  col.querySelector('.chat-fail')?.remove();
  if (msg._status === 'failed') {
    const f = document.createElement('div');
    f.className = 'chat-fail';
    f.innerHTML = 'Not sent · ' + CHAT_FAIL;
    col.appendChild(f);
  }
}

// "Jump to latest" button: shown once you've scrolled well up; carries a count of what arrived meanwhile.
function updateJumpBtn() {
  const box = $('chatMessages');
  const btn = $('chatToBottom');
  if (!btn) return;
  const far = box.scrollHeight - box.scrollTop - box.clientHeight > 260;
  btn.hidden = !far;
  if (!far) btn.dataset.n = '';
}
function bumpJump() {
  const btn = $('chatToBottom');
  btn.dataset.n = String((Number(btn.dataset.n) || 0) + 1);
  btn.querySelector('.chat-down-n').textContent = btn.dataset.n;
  updateJumpBtn();
}

// Enable or disable the chat compose bar. A retired group is read-only: the input +
// send are disabled and a small note replaces the placeholder cue. Restoring re-enables.
function setChatComposeEnabled(on) {
  const form = $('chatCompose');
  const input = $('chatInput');
  const send = $('chatSend');
  form.classList.toggle('is-readonly', !on);
  input.disabled = !on;
  send.disabled = !on;
  input.placeholder = on ? 'Message…' : 'This group is retired — chat is read-only';
}

// Reflect the chat unread count on the Chat tab badge.
function renderChatUnread() {
  const badge = $('chatUnread');
  const n = state.chatUnread[state.openGroupId] || 0;
  if (n > 0) {
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

// Chat is a full-screen layout: the group screen becomes a fixed flex column
// (top bar → Expenses/Chat tabs → message list → compose bar) sized by CSS to the
// viewport, so the page itself never scrolls and only the message list does. The
// class also hides the cover hero and collapses the top bar (see #groups.chat-active).
function setChatActive(on) {
  $('groups').classList.toggle('chat-active', on);
  updateGroupTopbar();
}

// Keep the compose bar above the on-screen keyboard. The layout is `position:fixed`
// with its bottom edge at `--kb` (keyboard height from visualViewport; 0 when closed).
function syncChatLayout() {
  if (!$('groups').classList.contains('chat-active')) return;
  const root = document.documentElement;
  const vv = window.visualViewport;
  const kb = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
  root.style.setProperty('--kb', `${Math.round(kb)}px`);
  // Keep the newest message visible when the keyboard opens/closes.
  const box = $('chatMessages');
  if (box) box.scrollTop = box.scrollHeight;
}
let vvBound = false;
function bindChatViewport(on) {
  const vv = window.visualViewport;
  if (!vv) return;
  if (on && !vvBound) {
    vv.addEventListener('resize', syncChatLayout);
    vv.addEventListener('scroll', syncChatLayout);
    vvBound = true;
  } else if (!on && vvBound) {
    vv.removeEventListener('resize', syncChatLayout);
    vv.removeEventListener('scroll', syncChatLayout);
    vvBound = false;
  }
}

// ---- Hero card choreography -------------------------------------------------------
// All three are Web Animations on the card, so nothing is left behind in inline styles and a
// cancel() always restores the resting layout.
//   revealHero   — opening a group: the card is wiped IN top→bottom (masked reveal).
//   collapseHero — Expenses→Chat: the card shutters UP to the height of the top bar (the exact
//                  spot the full-screen chat layout starts, so the swap is seamless).
//   expandHero   — Chat→Expenses: the mirror image, wiping back down.
// While it moves, the card keeps its full-size art/scrim (class .shuttering + --hh) and is just
// clipped by the rising/falling bottom edge — a true shutter, not a squash.
let tabSeq = 0;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const HERO_EASE = 'cubic-bezier(.5,0,.15,1)'; // soft start, long gentle landing (matches the pill glide)
const HERO_MS = 680;
const CARD_R = '0 0 30px 30px';

function cancelHeroAnim(clean = true) {
  const hero = $('groupHero');
  hero.getAnimations({ subtree: true }).forEach((a) => a.cancel());
  hero.classList.remove('shuttering');
  $('groupTopBar').classList.remove('fading');
  if (clean) {
    $('gdPaneExpenses').getAnimations().forEach((a) => a.cancel());
    updateGroupTopbar();
  }
}

function revealHero() {
  if (reducedMotion()) return;
  const hero = $('groupHero');
  hero.animate(
    [{ clipPath: `inset(0 0 100% 0 round ${CARD_R})` }, { clipPath: `inset(0 0 0 0 round ${CARD_R})` }],
    { duration: 640, easing: 'cubic-bezier(.22,1,.36,1)' }
  );
  hero.querySelector('.group-hero-info').animate(
    [{ opacity: 0, transform: 'translateY(-12px)' }, { opacity: 1, transform: 'none' }],
    { duration: 520, delay: 160, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }
  );
}

function heroFrames(from, to) {
  const f = (h, mb, r) => ({ height: `${h}px`, minHeight: `${h}px`, marginBottom: `${mb}px`, borderRadius: r });
  return [f(from.h, from.mb, from.r), f(to.h, to.mb, to.r)];
}

function collapseHero() {
  const hero = $('groupHero');
  const bar = $('groupTopBar');
  const full = hero.offsetHeight;
  const bh = bar.offsetHeight;
  hero.style.setProperty('--hh', `${full}px`);
  hero.classList.add('shuttering');
  bar.classList.add('fading'); // let the bar crossfade to solid in step with the shutter
  bar.style.setProperty('--bar-p', '1');
  bar.classList.add('scrolled');
  const opts = { duration: HERO_MS, easing: HERO_EASE, fill: 'forwards' };
  hero.querySelector('.group-hero-info').animate(
    [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-16px)' }],
    { duration: 380, easing: 'ease-in', fill: 'forwards' }
  );
  return hero.animate(heroFrames({ h: full, mb: 16, r: CARD_R }, { h: bh, mb: 8, r: '0' }), opts).finished.catch(() => {});
}

function expandHero() {
  const hero = $('groupHero');
  const bar = $('groupTopBar');
  const full = hero.offsetHeight;
  const bh = bar.offsetHeight;
  hero.style.setProperty('--hh', `${full}px`);
  hero.classList.add('shuttering');
  bar.classList.add('fading');
  hero.querySelector('.group-hero-info').animate(
    [{ opacity: 0, transform: 'translateY(-16px)' }, { opacity: 1, transform: 'none' }],
    { duration: 440, delay: 240, easing: 'ease-out', fill: 'backwards' }
  );
  hero
    .animate(heroFrames({ h: bh, mb: 8, r: '0' }, { h: full, mb: 16, r: CARD_R }), { duration: HERO_MS, easing: HERO_EASE })
    .finished.catch(() => {})
    .then(() => cancelHeroAnim());
}

// ---- Rubber band ------------------------------------------------------------------
// Pulling past the TOP stretches the cover (it grows by the displacement and drags the tabs +
// list down with it); pulling past the BOTTOM slides the content up. Both follow a resisted
// curve (rubberband.js) and spring back with no overshoot on release. Touch + wheel/trackpad.
// Not used in the full-screen chat (its list scrolls internally) or with reduced motion.
function initGroupRubberBand() {
  const scr = $('groups');
  let dir = 0; // 1 = pulling down past the top, -1 = pulling up past the bottom
  let anchor = 0; // touch Y where the overscroll began (so it starts from 0, not mid-gesture)
  let lastY = 0;
  let off = 0; // current displacement in px
  let raf = 0;
  let wheelAcc = 0;
  let wheelT = 0;

  const enabled = () => scr.classList.contains('active') && !scr.classList.contains('chat-active') && !reducedMotion();
  const atTop = () => (window.scrollY || 0) <= 0;
  const atBottom = () => (window.scrollY || 0) + window.innerHeight >= document.documentElement.scrollHeight - 1;
  const apply = (d, direction) => {
    off = d;
    scr.style.setProperty('--rb-top', direction === 1 ? `${d.toFixed(2)}px` : '0px');
    scr.style.setProperty('--rb-bot', direction === -1 ? `${d.toFixed(2)}px` : '0px');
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

  scr.addEventListener('touchstart', (e) => {
    lastY = e.touches[0].clientY;
    if (off > 0 && dir) {
      // Caught mid-spring: resume dragging from where it is, not from a snap to 0.
      stopSpring();
      const raw = unresist(off);
      anchor = dir === 1 ? lastY - raw : lastY + raw;
    }
  }, { passive: true });
  scr.addEventListener('touchmove', (e) => {
    if (!enabled()) return;
    const y = e.touches[0].clientY;
    if (!dir) {
      if (atTop() && y > lastY) { dir = 1; anchor = lastY; }
      else if (atBottom() && y < lastY) { dir = -1; anchor = lastY; }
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
  scr.addEventListener('touchend', end, { passive: true });
  scr.addEventListener('touchcancel', end, { passive: true });

  // Mouse wheel / trackpad: accumulate past-the-edge scroll, spring back once it stops.
  scr.addEventListener('wheel', (e) => {
    if (!enabled() || e.ctrlKey) return;
    if (!dir) {
      if (atTop() && e.deltaY < 0) dir = 1;
      else if (atBottom() && e.deltaY > 0) dir = -1;
      else return;
      wheelAcc = 0;
    } else if (raf && off > 0 && wheelAcc === 0) {
      stopSpring();
      wheelAcc = unresist(off); // caught mid-spring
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

// Slide the pill under the active tab. The pill is positioned by its left/right insets and
// the two edges animate on different timings (see .gd-pill in styles.css): the edge it's
// moving TOWARD leads, the trailing edge catches up — a stretch-then-settle "glide". Opening
// a group, resizes and first layout place it without animating.
function movePill(animate) {
  const wrap = $('gdTabs');
  const pill = $('gdPill');
  const on = wrap.querySelector('.gd-tab.on');
  if (!pill || !on || !wrap.clientWidth) return; // hidden screen: ResizeObserver re-places it
  const left = on.offsetLeft;
  const right = wrap.clientWidth - (left + on.offsetWidth);
  const prev = pill.dataset.left == null ? left : Number(pill.dataset.left);
  pill.classList.toggle('no-anim', !animate || pill.dataset.left == null);
  pill.dataset.dir = left >= prev ? 'r' : 'l';
  pill.style.left = `${left}px`;
  pill.style.right = `${right}px`;
  pill.dataset.left = String(left);
}

// Show one pane of the group-detail screen ('expenses' | 'chat') and light its tab.
// The add-expense FAB belongs to the Expenses pane only. Switching to Chat lazily
// loads messages, joins presence, and clears unread. We deliberately do NOT focus
// the input on open — that would pop the keyboard unbidden; the user taps to type.
async function applyGdTab(name, { animate = true } = {}) {
  const seq = ++tabSeq;
  cancelHeroAnim(); // a quick second tap must not fight a half-finished shutter
  closeCrew(true);
  gdTab = name;
  document.querySelectorAll('#gdTabs .gd-tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  movePill(animate);
  const chat = name === 'chat';
  const wasChat = $('groups').classList.contains('chat-active');
  // Animate only a real, visible switch near the top of the page (a deep-scrolled hero is
  // already off-screen, so a shutter would play to nobody).
  const canAnim = animate && !reducedMotion() && $('groups').classList.contains('active') && (window.scrollY || 0) < 8 && chat !== wasChat;
  if (canAnim && chat) {
    // Expenses → Chat: the card wipes UP like a shutter while the pill glides; the page then
    // swaps to the full-screen chat layout in exactly the spot the collapsed card left.
    $('gdPaneExpenses').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-in', fill: 'forwards' });
    await collapseHero();
    if (seq !== tabSeq) return; // superseded by a newer tap
  }
  $('gdPaneExpenses').hidden = chat;
  $('gdPaneChat').hidden = !chat;
  $('gdPaneExpenses').getAnimations().forEach((a) => a.cancel());
  // Chat = full-screen layout (hero hidden, collapsed bar, fixed viewport column).
  if (canAnim && !chat) $('groupTopBar').classList.add('fading'); // so the bar crossfades back to transparent
  setChatActive(chat);
  if (chat) cancelHeroAnim(false); // shutter finished; the card is now display:none
  if (canAnim) {
    const pane = chat ? $('gdPaneChat') : $('gdPaneExpenses');
    pane.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 340, easing: 'ease-out' });
    if (!chat) expandHero(); // Chat → Expenses: the card wipes back DOWN
  }
  if (chat) window.scrollTo(0, 0);
  refreshUrl(); // keep ?tab=chat in sync so a refresh stays on this tab
  const g = state.groups.find((x) => x.id === state.openGroupId);
  // FAB only on Expenses (and never on a retired group, handled in renderGroupDetail).
  const fab = $('groupAddBtn').closest('.fab');
  if (fab) fab.style.display = chat || (g && g.retired) ? 'none' : '';
  if (!chat) { bindChatViewport(false); return; }
  if (!g) return;

  // Entering chat: remember how many are unseen, then clear the badge.
  const unread = state.chatUnread[g.id] || 0;
  state.chatUnread[g.id] = 0;
  renderChatUnread();
  // A retired group is read-only: history stays readable, but no new messages.
  setChatComposeEnabled(!g.retired);
  joinChatPresence(g.id);
  bindChatViewport(true);
  if (!messagesLoaded.has(g.id)) $('chatMessages').innerHTML = skelChat(); // shimmer while the first page loads
  await prefetchChat(g.id); // shares the once-guard + in-flight promise from open
  if (state.openGroupId === g.id && gdTab === 'chat') {
    renderGroupChat(g, unread);
    syncChatLayout();
  }
}

// Placeholder content for the group screen while a refresh-restored group's cloud data loads
// (see preactivateGroups). renderGroupDetail replaces all of it, so nothing here needs undoing
// besides the class it clears itself.
export function showGroupSkeleton() {
  $('groups').classList.add('skeleton-mode');
  const dark = (w, h, extra = '') => `<span class="skel skel-on-dark" style="width:${w};height:${h}px;${extra}"></span>`;
  $('groupDetailTitle').style.fontSize = '';
  $('groupDetailTitle').innerHTML = dark('120px', 16, 'display:inline-block;vertical-align:middle');
  $('groupGearBtn').innerHTML = icon.gear({ size: 20 });
  $('groupHeroTotal').style.fontSize = '';
  $('groupHeroTotal').innerHTML = dark('170px', 40, 'display:block;margin:4px auto 0;border-radius:12px');
  $('groupMemberCount').innerHTML = dark('84px', 14, 'display:inline-block');
  $('groupHeroAvatars').innerHTML = '';
  $('groupRetiredBanner').innerHTML = '';
  $('groupPendingBanner').innerHTML = '';
  $('groupOwe').innerHTML = '';
  $('groupOwedTo').innerHTML = '';
  $('groupExpenseList').innerHTML = skelExpenseList();
  $('groupAddBtn').closest('.fab').style.display = 'none';
}

// Open the Groups popover (list + create/join). Group detail remains a full page.
export function showGroups() {
  $('overlay').classList.remove('open');
  loadCloudData(); // refresh in background; onGroupData re-renders the list
  if (!cloudEnabled()) {
    $('groupsAuthGate').style.display = 'block';
    $('groupsContent').style.display = 'none';
    $('groupsAuthGate').textContent = 'Cloud backend is not configured for this app, so group features are unavailable.';
  } else if (!state.user && !state.booting) {
    $('groupsAuthGate').style.display = 'block';
    $('groupsContent').style.display = 'none';
    $('groupsAuthGate').textContent = 'Sign in with Google (menu → Sign in) to create and join groups.';
  } else {
    $('groupsAuthGate').style.display = 'none';
    $('groupsContent').style.display = 'block';
    renderGroupList();
  }
  $('groupsOverlay').classList.add('open');
  setUrlParam('list', '1'); // refresh while the list is open reopens it
}

export function closeGroupsPopover() {
  $('groupsOverlay').classList.remove('open');
  setUrlParam('list', null);
}

// Open a group's full detail page (from the popover, or a group txn row).
// `focusExpId` (optional): scroll to and flash that expense once rendered.
// `openChat` (optional): open straight to the Chat tab (used by the deep link).
// `opts.via` (optional): an overlay the user came through (e.g. 'groupsList'); Back
// reopens it. `opts.replace`: swap the current nav entry instead of pushing (used when
// a group is opened from the create-group form, so Back doesn't return to that form).
export function showGroupDetail(id, focusExpId = null, openChat = false, opts = {}) {
  // Leaving any previously-open group's chat: drop its presence.
  if (state.openGroupId && state.openGroupId !== id) leaveChatPresence(state.openGroupId);
  closeCrew(true);
  state.openGroupId = id;
  state.focusGroupExpId = focusExpId;
  gdTab = 'expenses'; // default; applyGdTab flips to chat below when requested
  closeGroupsPopover();
  navTo('groups', { via: opts.via, replace: !!opts.replace });
  playEnter(); // balance cards + day groups rise in, one after another
  renderGroupDetail();
  // Warm the chat on open: fetch the last page of messages in the background so
  // switching to the Chat tab shows them instantly. applyGdTab's once-guard picks
  // this up (marks loaded), and re-renders if the user is already on the tab.
  prefetchChat(id);
  // A fully-settled simplified group closes its books (no-op otherwise).
  maybeCloseBooks(id).then((closed) => {
    if (closed && state.openGroupId === id) renderGroupDetail();
  });
  if (openChat) applyGdTab('chat', { animate: false });
  else {
    applyGdTab('expenses', { animate: false });
    revealHero(); // masked wipe-in, top → bottom
  }
}

// Background prefetch of a group's messages on open (once per group). Kept separate
// from applyGdTab so a plain open doesn't block on the network; the tab switch reuses
// the cached result via the shared `messagesLoaded` guard. Dedupes concurrent callers
// (group open + an immediate Chat-tab tap) onto one in-flight fetch. The awaiting
// caller (applyGdTab) does the paint — with the unread position — once this resolves.
function prefetchChat(id) {
  if (messagesLoaded.has(id)) return Promise.resolve();
  if (chatLoading.has(id)) return chatLoading.get(id);
  const p = loadMessages(id)
    .then(() => {
      messagesLoaded.add(id);
    })
    .finally(() => chatLoading.delete(id));
  chatLoading.set(id, p);
  return p;
}

// Re-render whatever group view is currently visible (called on cloud data reload).
export function refreshGroupsView() {
  if ($('groupsOverlay').classList.contains('open') && state.user) renderGroupList();
  if ($('groups').classList.contains('active') && state.openGroupId) renderGroupDetail();
  if ($('groupSettings').classList.contains('active') && state.openGroupId) renderGroupSettings();
}

// Full-screen group settings/actions (opened by the gear on the cover).
function renderGroupSettings() {
  const g = state.groups.find((x) => x.id === state.openGroupId);
  if (!g) {
    renderForScreen(navBack());
    return;
  }
  const owner = g.role === 'owner';
  // A clickable row: [icon] label ... optional right-side control. The whole row
  // carries data-act so the delegated handler routes it.
  const row = (id, ico, label, { cls = '', trailing = '' } = {}) =>
    `<button class="gs-row ${cls}" data-act="${id}"><span class="gs-ico">${ico}</span><span class="gs-label">${label}</span>${trailing}</button>`;

  // --- Top: the group itself. Whole row edits name/cover; pencil is the affordance.
  // A direct split has no cover/name to edit, so its top row is static.
  const topRow = g.direct
    ? `<div class="gs-group-row gs-group-row--static">
        <span class="gs-group-cover">${thumbMarkup(g)}</span>
        <span class="gs-group-meta"><span class="gs-group-name">${nameHtml(g)}</span><span class="gs-group-sub">Direct split · ${g.members.length} member${g.members.length === 1 ? '' : 's'}</span></span>
      </div>`
    : `<button class="gs-group-row" data-act="edit">
        <span class="gs-group-cover">${thumbMarkup(g)}</span>
        <span class="gs-group-meta"><span class="gs-group-name">${g.name}</span><span class="gs-group-sub">${g.members.length} member${g.members.length === 1 ? '' : 's'}</span></span>
        <span class="gs-edit-ico">${icon.edit({ size: 18 })}</span>
      </button>`;

  // --- Group members: add + share invite. A retired group takes no new members;
  // a direct split has no invite link (and adding people would make it a real group).
  const memberRows = g.retired
    ? ''
    : g.direct
      ? row('add', icon.users({ size: 18 }), 'Add members')
      : [row('add', icon.users({ size: 18 }), 'Add members'), row('invite', icon.share({ size: 18 }), 'Invite link')].join('');

  // --- Danger zone: retire (distinct), leave, delete.
  const dangerRows = [
    owner ? row('retire', icon.archive({ size: 18 }), g.retired ? 'Reactivate group' : 'Retire group', { cls: 'gs-retire' }) : '',
    row('leave', icon.logout({ size: 18 }), 'Leave group', { cls: 'gs-warn' }),
    owner ? row('delete', icon.trash({ size: 18 }), 'Delete group', { cls: 'gs-danger' }) : '',
  ].filter(Boolean).join('');

  // --- Advanced: group-wide "simplify debts" toggle. Minimizes the number of
  // repayments to settle the group; everyone sees the same simplified payments.
  // Locked on once payments were settled through it (they'd be lost from the
  // regular view) — see simplifyGuard.js.
  const simplifyLocked = simplifyOffBlocked(g, state.settlements);
  const simplifySub = simplifyLocked ? 'Stays on — payments were settled through simplified debts' : 'Combine debts to reduce the number of repayments';
  const simplifyRow = `<button class="gs-row gs-toggle-row${simplifyLocked ? ' is-locked' : ''}" data-act="simplify"${simplifyLocked ? ' aria-disabled="true"' : ''}>
      <span class="gs-ico">${icon.simplify({ size: 18 })}</span>
      <span class="gs-label gs-label-stack"><span>Simplify group debts</span><span class="gs-sub">${simplifySub}</span></span>
      <span class="switch${g.simplifyDebts ? ' on' : ''}${simplifyLocked ? ' locked' : ''}" id="simplifySwitch"></span>
    </button>`;

  $('gsBody').innerHTML = `
    <div class="gs-section">${topRow}</div>
    ${memberRows ? `<p class="gs-section-title">Group members</p><div class="gs-section">${memberRows}</div>` : ''}
    <p class="gs-section-title">Advanced</p>
    <div class="gs-section">${simplifyRow}</div>
    <div class="gs-section gs-section-danger">${dangerRows}</div>`;
}

export function showGroupSettings() {
  if (!state.openGroupId) return;
  navTo('groupSettings');
  renderGroupSettings();
}

// Open the add-member picker (from the cover members button or settings -> Add member).
function openMemberPicker() {
  const g = state.groups.find((x) => x.id === state.openGroupId);
  if (!g || g.retired) return; // no adding members to a retired group
  $('memberSearch').value = '';
  renderMemberResults();
  $('memberModal').classList.add('open');
  setTimeout(() => $('memberSearch').focus(), 60);
}

// Share the invite via the native share sheet (WhatsApp/Messages/etc.) with a
// tap-to-join link, falling back to copying the invite text where Web Share
// isn't available.
async function shareInvite() {
  const g = state.groups.find((x) => x.id === state.openGroupId);
  if (!g) return;
  const { url, text } = buildInvite(g);
  try {
    if (navigator.share) {
      await navigator.share({ title: `Join "${g.name}"`, text, url });
    } else {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toastSuccess('Invite copied — paste it to your friends');
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return; // user dismissed the share sheet
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toastSuccess('Invite copied — paste it to your friends');
    } catch {
      toastError('Could not share the invite.');
    }
  }
}

// Dispatch a row tap on the full-screen group settings page.
async function handleSettingsAction(act) {
  const g = state.groups.find((x) => x.id === state.openGroupId);
  if (!g) return;
  switch (act) {
    case 'edit':
      openGroupIconModal();
      break;
    case 'add':
      openMemberPicker();
      break;
    case 'invite':
      shareInvite();
      break;
    case 'simplify': {
      const target = !g.simplifyDebts;
      if (!target && simplifyOffBlocked(g, state.settlements)) {
        await confirmModal(SIMPLIFY_LOCKED_MSG, { title: 'Simplify stays on', confirmLabel: 'OK', alert: true });
        break;
      }
      // Optimistic: flip the switch immediately so it feels responsive, then persist.
      const sw = $('simplifySwitch');
      if (sw) sw.classList.toggle('on', target);
      const ok = await setGroupSimplify(g.id, target);
      renderGroupSettings(); // reflect the persisted state (reverts the switch if it failed)
      if (ok) refreshGroupsView();
      break;
    }
    case 'retire': {
      const msg = g.retired
        ? `Reactivate "${g.name}"? Members will be able to add expenses and settle balances again.`
        : `Retire "${g.name}"? It becomes read-only — no new expenses and no settling — but stays viewable, and you can reactivate it anytime.`;
      if (!(await confirmModal(msg, { title: g.retired ? 'Reactivate group' : 'Retire group', confirmLabel: g.retired ? 'Reactivate' : 'Retire' }))) return;
      const ok = await setGroupRetired(g.id, !g.retired);
      if (ok) {
        renderGroupSettings();
        toastSuccess(g.retired ? 'Group reactivated' : 'Group retired');
      }
      break;
    }
    case 'leave': {
      // Leaving with unsettled shares would make them vanish from everyone's balances.
      const gExps = state.groupExpenses.filter((x) => x.group_id === g.id);
      const gIds = new Set(gExps.map((x) => x.id));
      if (leaveBlocked(state.user?.id, gExps, state.mySplits.filter((s) => gIds.has(s.expense_id)), state.settlements.filter((t) => t.group_id === g.id))) {
        await confirmModal(LEAVE_BLOCKED_MSG, { title: 'Can’t leave yet', confirmLabel: 'OK', alert: true });
        break;
      }
      if (!(await confirmModal(`Leave "${g.name}"? You'll stop seeing its expenses.`, { title: 'Leave group', confirmLabel: 'Leave', danger: true }))) return;
      const ok = await leaveGroup(g.id);
      if (ok) {
        state.openGroupId = null;
        navReset('home');
        renderForScreen('home');
        toastSuccess('You left the group');
      }
      break;
    }
    case 'delete': {
      if (!(await confirmModal(`"${g.name}" and all its expenses will be removed for everyone. This cannot be undone.`, { title: 'Confirm delete', confirmLabel: 'Hold to delete', danger: true, hold: true }))) return;
      const ok = await deleteGroup(g.id);
      if (ok) {
        state.openGroupId = null;
        navReset('home');
        renderForScreen('home');
        toastSuccess('Group deleted');
      }
      break;
    }
  }
}

// ---- Member picker (add friends by name / number) --------------------------

let memberSearchSeq = 0;

// Render search results for the picker. Friends match by name or number locally;
// a full 10-digit number with no friend match falls back to the exact-user RPC so
// you can add anyone registered (not just existing friends).
async function renderMemberResults() {
  const seq = ++memberSearchSeq;
  const q = $('memberSearch').value;
  const friends = myFriends(state.openGroupId); // excludes self + current members
  if (!q.trim()) {
    $('memberResults').innerHTML = friends.length
      ? friends.map(memberResultRow).join('')
      : '<div class="member-empty">No friends to add yet. Search by mobile number, or share the invite link below.</div>';
    return;
  }
  let results = matchFriends(friends, q);
  if (!results.length && q.replace(/\D/g, '').length >= 10) {
    const u = await findUserByPhone(q);
    // Skip if this result is already a member of the open group.
    const g = state.groups.find((x) => x.id === state.openGroupId);
    const already = u && g && g.members.some((m) => m.id === u.id);
    if (u && !already) results = [{ id: u.id, name: u.name, avatar: u.avatar, phone: null }];
  }
  if (seq !== memberSearchSeq) return; // a newer keystroke superseded this one
  $('memberResults').innerHTML = results.length
    ? results.map(memberResultRow).join('')
    : '<div class="member-empty">No match. They may not be on the app yet — share the invite link.</div>';
}

function memberResultRow(f) {
  const av = f.avatar
    ? `<span class="member-row-av member-avatar"><img src="${f.avatar}" alt="" referrerpolicy="no-referrer"/></span>`
    : `<span class="member-row-av member-avatar" style="background:${avatarColor(f.id)}">${(f.name || '?').charAt(0).toUpperCase()}</span>`;
  return `<button class="member-result" data-add="${f.id}">${av}<span class="member-row-name">${f.name}</span><span class="member-add-plus">+</span></button>`;
}

export function initGroupsView() {
  // Group detail back -> previous screen (home, category, …).
  $('groupsBackBtn').onclick = () => {
    if (state.openGroupId) leaveChatPresence(state.openGroupId);
    state.openGroupId = null;
    bindChatViewport(false);
    setChatActive(false); // leave chat layout behind
    const to = navBack();
    renderForScreen(to);
  };
  // "+" on the group detail page: add an expense pre-tagged to this group.
  // Use the same SVG plus icon as the main FAB (header.js) so they match.
  $('groupAddBtn').innerHTML = icon.plus({ size: 28 });
  $('groupAddBtn').onclick = () => {
    if (state.openGroupId) showAddForGroup(state.openGroupId);
  };
  // Cover gear -> full-screen group settings. Members button -> add-member picker.
  $('groupGearBtn').onclick = showGroupSettings;
  $('membersBtn').onclick = openMemberPicker;
  initHeroCrew();
  // Solidify the top bar as the cover scrolls away (one update per animation frame).
  let topbarTick = false;
  window.addEventListener('scroll', () => {
    if (topbarTick || !$('groups').classList.contains('active')) return;
    topbarTick = true;
    requestAnimationFrame(() => {
      topbarTick = false;
      updateGroupTopbar();
    });
  }, { passive: true });
  $('gsBackBtn').innerHTML = icon.back({ size: 20 });
  $('gsBackBtn').onclick = () => renderForScreen(navBack());
  $('gsBody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (btn) handleSettingsAction(btn.dataset.act);
  });
  // Group cover/name editor modal (opened via settings -> Edit group).
  $('giconSwatches').addEventListener('click', (e) => {
    const sw = e.target.closest('.theme-swatch');
    if (!sw) return;
    giSelTheme = sw.dataset.theme;
    giPhotoFile = null;
    giPhotoPreview = null; // choosing a cover clears a pending/existing photo
    renderIconModal();
  });
  $('giconPhotoBtn').querySelector('.pub-ico').innerHTML = icon.upload({ size: 16 });
  $('giconPhotoBtn').onclick = () => $('giconPhotoInput').click();
  $('giconPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    giPhotoFile = await downscaleImage(file);
    if (giPhotoPreview && giPhotoPreview.startsWith('blob:')) URL.revokeObjectURL(giPhotoPreview);
    giPhotoPreview = URL.createObjectURL(giPhotoFile);
    renderIconModal();
  });
  $('giconCancel').onclick = () => $('groupIconModal').classList.remove('open');
  $('groupIconModal').onclick = (e) => {
    if (e.target === $('groupIconModal')) $('groupIconModal').classList.remove('open');
  };
  $('giconSave').onclick = () => withBusy($('giconSave'), saveGroupIcon);
  async function saveGroupIcon() {
    const g = state.groups.find((x) => x.id === state.openGroupId);
    const newName = $('gsettName').value.trim();
    if (!newName) {
      $('gsettName').focus();
      toastError('Group name can’t be empty.');
      return;
    }
    if (!g) return;
    if (newName !== g.name) {
      const nameOk = await renameGroup(state.openGroupId, newName);
      if (!nameOk) return;
    }
    // Save the chosen cover (color). A newly-picked photo uploads + overrides;
    // clearing the photo (chose a cover design) resets photo_url to null.
    await setGroupIcon(state.openGroupId, { color: giSelTheme });
    if (giPhotoFile) {
      const url = await uploadGroupImage(giPhotoFile, state.openGroupId);
      if (url) await setGroupPhoto(state.openGroupId, url);
    } else if (!giPhotoPreview && g.photo) {
      await setGroupPhoto(state.openGroupId, null); // photo removed in favor of a cover
    }
    $('groupIconModal').classList.remove('open');
    renderGroupDetail();
  }

  // Popover close + backdrop click.
  $('closeGroupsSheet').innerHTML = icon.close({ size: 20 });
  $('closeGroupsSheet').onclick = closeGroupsPopover;
  $('groupsOverlay').onclick = (e) => {
    if (e.target === $('groupsOverlay')) closeGroupsPopover();
  };

  $('grpPanes').addEventListener('click', (e) => {
    const tile = e.target.closest('.group-tile');
    if (tile) showGroupDetail(tile.dataset.group, null, false, { via: 'groupsList' });
  });

  // Back from a group opened out of the list reopens the list (not home).
  setReturnViaHandler((via) => {
    if (via === 'groupsList') showGroups();
  });
  // Persist the Chat tab in the URL (nav.js owns the rest of the restore params).
  setUrlExtras((id) => (id === 'groups' || id === 'groupSettings') && gdTab === 'chat' ? { tab: 'chat' } : {});

  // Tab switch between Active and Retired groups (click or swipe). Panes are already
  // rendered on both sides, so switching only slides the track — no re-render needed.
  $('grpTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.grp-tab');
    if (tab) setGroupTab(tab.dataset.tab);
  });

  // Horizontal swipe on the list slides between Active/Retired. Mirrors the date-stepper
  // gesture (initDateStepper): touchend delta with a 40px threshold, and clearly more
  // horizontal than vertical so vertical scroll / tile scroll aren't hijacked.
  {
    let sx = null;
    let sy = null;
    const panes = $('grpPanes');
    panes.addEventListener('touchstart', (e) => {
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
    }, { passive: true });
    panes.addEventListener('touchend', (e) => {
      if (sx == null) return;
      const dx = e.changedTouches[0].clientX - sx;
      const dy = e.changedTouches[0].clientY - sy;
      sx = sy = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        setGroupTab(dx < 0 ? 'retired' : 'active'); // swipe left -> retired, right -> active
      }
    }, { passive: true });
  }

  // --- Group detail: Expenses / Chat tabs ---
  $('chatSend').innerHTML = icon.send({ size: 20 });
  initGroupRubberBand();
  // Re-place the pill (no animation) whenever the strip's width changes — first show of the
  // screen, window resize, entering/leaving the full-screen chat layout.
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => movePill(false)).observe($('gdTabs'));
  $('gdTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.gd-tab');
    if (tab) applyGdTab(tab.dataset.tab);
  });

  // Compose. Sending is instant: the bubble appears the moment you press send (the network comes
  // after, in the background), the box clears, and focus stays so the keyboard doesn't flicker.
  {
    const input = $('chatInput');
    const form = $('chatCompose');
    const fit = () => {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 120) + 'px';
      form.classList.toggle('has-text', !!input.value.trim());
    };
    input.addEventListener('input', fit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    $('chatSend').addEventListener('mousedown', (e) => e.preventDefault()); // keep the keyboard open
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const body = input.value;
      if (!body.trim() || !state.openGroupId) return;
      // Retired groups are read-only — never send (the bar is disabled, but guard anyway).
      const g = state.groups.find((x) => x.id === state.openGroupId);
      if (g?.retired) return;
      input.value = '';
      fit();
      input.focus();
      if (!sendMessage(state.openGroupId, body)) {
        input.value = body; // couldn't even queue it (signed out?) — keep the text
        fit();
      }
    });
  }
  onMessageStatus(updateChatStatus);
  $('chatMessages').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    const row = b?.closest('.chat-row');
    if (!b || !row || !state.openGroupId) return;
    if (b.dataset.act === 'retry') retryMessage(state.openGroupId, row.dataset.mid);
    else if (b.dataset.act === 'del') discardMessage(state.openGroupId, row.dataset.mid);
  });
  $('chatMessages').addEventListener('scroll', updateJumpBtn, { passive: true });
  $('chatToBottom').innerHTML = `${icon.chevronDown ? icon.chevronDown({ size: 18 }) : '↓'}<span class="chat-down-n"></span>`;
  $('chatToBottom').addEventListener('click', () => {
    const box = $('chatMessages');
    box.scrollTo({ top: box.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
  });

  // Live incoming messages (from the shared realtime channel). If it's for the
  // group + chat pane currently open, append a bubble; otherwise bump its unread.
  onMessage((msg) => {
    if (msg.group_id === state.openGroupId && gdTab === 'chat') {
      const g = state.groups.find((x) => x.id === msg.group_id);
      if (g) appendChatMessage(g, msg);
    } else if (msg.sender_id !== state.user?.id) {
      state.chatUnread[msg.group_id] = (state.chatUnread[msg.group_id] || 0) + 1;
      if (msg.group_id === state.openGroupId) renderChatUnread();
    }
  });

  // --- Add-member picker ---
  $('memberSearch').addEventListener('input', renderMemberResults);
  $('memberResults').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-add]');
    if (!btn) return;
    const ok = await withBusy(btn, () => addMemberToGroup(state.openGroupId, btn.dataset.add));
    if (ok) {
      renderGroupDetail();
      renderMemberResults(); // refresh so the added person drops out of results
      toastSuccess('Member added');
    }
  });
  $('memberInviteBtn').onclick = shareInvite; // reuse the invite-share flow
  $('memberClose').onclick = () => $('memberModal').classList.remove('open');
  $('memberModal').onclick = (e) => {
    if (e.target === $('memberModal')) $('memberModal').classList.remove('open');
  };


  $('groupOwe').addEventListener('click', async (e) => {
    const btn = e.target.closest('.owe-settle');
    if (!btn) return;
    // One settle at a time: a second tap while the popup / save is running is ignored
    // (a doubled transfer would count the payment twice).
    if (oweSettleBusy) return;
    oweSettleBusy = true;
    try {
      await settleFromOweCard(btn);
    } finally {
      oweSettleBusy = false;
    }
  });

  async function settleFromOweCard(btn) {
    const g = state.groups.find((x) => x.id === state.openGroupId);
    const payeeId = btn.dataset.payer;
    const name = g ? memberName(g, payeeId) : 'this person';
    // Amount you owe them (net, or re-routed under simplify) — for the UPI pre-fill.
    const owe = owedByUserInGroup(state.openGroupId).byPayer.find((o) => o.payerId === payeeId);
    const simplified = g && g.simplifyDebts;
    const { confirmed, pay } = await askSettle(g, payeeId, owe ? owe.amount : 0, {
      note: `Settle ${g ? g.name : ''}`.trim(),
      hint: simplified ? `Records your payment to ${name}.` : `Clears everything between you and ${name}.`,
    });
    if (!confirmed) return;
    // Fold the settled person's row away (or the whole card if they were the last)
    // while the cloud write runs; the re-render below shows the new balances.
    const row = btn.closest('.bal-row');
    const card = row?.closest('.bal-card');
    const leaving = card && card.querySelectorAll('.bal-row').length <= 1 ? card : row;
    // Simplified view: the payee is a re-routed creditor, so record just this
    // one payment (shares untouched); other transfers stay open until paid.
    const work = simplified
      ? settleSimplifiedTransfer(state.openGroupId, payeeId, owe ? owe.amount : 0)
      : settleUpWithMember(state.openGroupId, payeeId, pay);
    await Promise.all([work, collapseOut(leaving)]);
    renderGroupDetail();
  }

  bindRowKeys($('groupExpenseList'));
  $('groupExpenseList').addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.gedit');
    if (editBtn) {
      openEditGroup(editBtn.dataset.gid);
      return;
    }
    const delBtn = e.target.closest('.gdel');
    if (delBtn) {
      const gid = delBtn.dataset.gid;
      if (expenseHasPayment(gid)) {
        toastError(LOCKED_DELETE_MSG);
        return;
      }
      if (!(await confirmModal('This removes the expense for everyone in the group. It cannot be undone.', { title: 'Confirm delete', confirmLabel: 'Hold to delete', danger: true, hold: true }))) return;
      await Promise.all([deleteGroupExpense(gid), collapseOut(delBtn.closest('.txn'))]);
      renderGroupDetail();
      return;
    }
    // Footer "Settle your share" button on the row itself.
    const settleBtn = e.target.closest('[data-settle]');
    if (settleBtn) {
      if (await confirmAndSettleShare(settleBtn.dataset.settle)) renderGroupDetail();
      return;
    }
    // Collapse / expand a date group when its header is tapped.
    const hdr = e.target.closest('.date-header');
    if (hdr) {
      const grp = hdr.closest('.date-group');
      const date = grp.dataset.date;
      const entries = grp.querySelector('.date-entries');
      const chevron = grp.querySelector('.chevron');
      entries.classList.add('anim'); // animate this user-driven fold (not fresh renders)
      if (groupCollapsed.has(date)) {
        groupCollapsed.delete(date);
        entries.classList.remove('collapsed');
        chevron.classList.add('open');
      } else {
        groupCollapsed.add(date);
        entries.classList.add('collapsed');
        chevron.classList.remove('open');
      }
      return;
    }
    // Fall through: tapping the row (anywhere else) expands / collapses its details in place.
    // Checked last so the action buttons above win.
    const row = e.target.closest('.expandable');
    if (row && !e.target.closest('.txn-more')) toggleRow(row);
  });
}
