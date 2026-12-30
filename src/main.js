// App entry point: load styles, initialize state, wire top-level UI, and boot.

import './styles.css';
import { registerSW } from 'virtual:pwa-register';

import { state } from './state.js';
import { initState } from './storage.js';
import { initialCat, initialPay } from './format.js';
import { $ } from './dom.js';

import { render, showHome, initHome } from './views/home.js';
import { renderCategoryView, initCategory, showCategoryView } from './views/category.js';
import { renderAnalytics, initAnalytics, showAnalytics } from './views/analytics.js';
import { initAddEdit, renderGroupChips } from './views/addEdit.js';
import { initHeader, renderHomeActions } from './views/header.js';
import { initScreenRubberBand } from './views/rubber.js';
import { initBackNav } from './backnav.js';
import { initSwipe } from './views/swipe.js';
import { initCategories } from './features/categories.js';
import { initPayments } from './features/payments.js';
import { initPreferences } from './features/preferences.js';
import { initBackup } from './features/backup.js';
import { initFilter } from './features/filter.js';
import { initProfile, loadMyProfile, refreshUpiButton } from './features/profile.js';
import { initOnboarding, onboardingIfNeeded } from './features/onboarding.js';
import { initNewGroup } from './views/newGroup.js';
import { autoEnablePush, enablePush, disablePush, isSubscribed, pushStatus, pushSupported } from './features/push.js';
import { initAuth, onAuthChange, hasStoredSession } from './features/auth.js';
import { initGroupsFeature, loadCloudData, onGroupData, subscribeRealtime, unsubscribeRealtime, joinGroupByCode } from './features/groups.js';
import { initGroupsView, refreshGroupsView, showGroupDetail, showGroups, showGroupSettings, showGroupSkeleton } from './views/groups.js';
import { renderSyncUI, onLoginSync, onSynced } from './features/sync.js';
import { showCoachmark } from './coachmark.js';
import { preactivateGroups, setUrlParam } from './nav.js';
import { cloudEnabled } from './supabase.js';
import { persistPrefs } from './storage.js';
import { initWhatsNew, maybeShowWhatsNew, openWhatsNew } from './features/whatsnew.js';
import { initMotion, playEnter } from './motion.js';

// Deep-link join: capture ?join=CODE from the invite link, then strip it from the
// URL so a refresh/re-login doesn't re-trigger. Handled after login + cloud load.
let pendingJoinCode = null;
// Deep-link open: capture ?group=ID(&exp=ID) from a tapped push notification (or an
// openWindow when the app was closed), then strip it. Opened after cloud load.
let pendingOpen = null;
// Deep-link: a tapped "what's new" broadcast push opens the tutorial carousel.
let pendingWhatsNew = false;
// Refresh-restore: the screen the user was on when the page was (re)loaded, mirrored
// into the URL by nav.js. Groups ride the existing ?group= path (pendingOpen); the
// month-scoped personal screens come back via ?screen= (+ ?cat= for a category view).
let pendingScreen = null;
// Refresh-restore: the groups list popover was open (?list=1). Reopened once signed in.
let pendingList = false;
try {
  const params = new URLSearchParams(window.location.search);
  const hadExp = params.has('exp') || params.has('chat');
  const code = params.get('join');
  if (code) {
    pendingJoinCode = code.trim().toUpperCase();
    params.delete('join');
  }
  const groupId = params.get('group');
  if (groupId) {
    pendingOpen = {
      groupId,
      expId: params.get('exp') || null,
      // ?chat=1 is the one-shot push deep-link; ?tab=chat is the persisted refresh state.
      chat: params.get('chat') === '1' || params.get('tab') === 'chat',
      settings: params.get('settings') === '1',
      via: params.get('from') || null, // overlay Back should reopen (e.g. 'groupsList')
    };
    // Strip only the one-shot focus params; keep ?group= in the URL so a refresh while
    // viewing the group re-enters it (and the URL doesn't flicker clean→restored). nav.js
    // keeps ?group= accurate as the user navigates away.
    params.delete('exp');
    params.delete('chat');
  }
  const screen = params.get('screen');
  if (screen === 'analytics' || screen === 'catview') {
    pendingScreen = { screen, cat: params.get('cat') || null };
    // Keep ?screen=/?cat= in the URL too — same reason: stable URL across the restore.
  }
  // Groups list popover open at refresh time (only when no screen/group takes priority).
  if (params.get('list') === '1' && !groupId && !pendingScreen) pendingList = true;
  if (params.get('whatsnew') === '1') {
    pendingWhatsNew = true;
    params.delete('whatsnew');
  }
  // Only rewrite the URL to drop the consumed one-shot params (join/exp/chat/whatsnew).
  // The restore params (group/screen/cat) stay — nav.js owns them from here on.
  if (code || hadExp || pendingWhatsNew) {
    const qs = params.toString();
    const clean = window.location.pathname + (qs ? '?' + qs : '') + window.location.hash;
    window.history.replaceState(window.history.state || {}, '', clean);
  }
} catch {
  /* no-op: malformed URL */
}

// Month nav (dispatched from the header) refreshes the active list views.
document.addEventListener('month-change', (e) => {
  playEnter(e.detail?.dir || 'rise'); // the new month's days slide in from the side you swiped
  render();
  if (state.filterCat) renderCategoryView();
  if ($('analytics').classList.contains('active')) renderAnalytics();
});

// Profile saved (name/upi/phone changed) -> refresh the header avatar + pending
// dot, and the groups view (its pending indicator).
document.addEventListener('profile-updated', () => {
  renderHomeActions();
  refreshGroupsView();
});

// Load data, then seed the current selections from user defaults.
initState();
state.selCat = initialCat();
state.selPay = initialPay();

// Wire all screens and features.
initMotion();
initHeader();
initHome();
initCategory();
initAnalytics();
initAddEdit();
initCategories();
initPayments();
initPreferences();
initBackup();
initFilter();
initProfile();
initOnboarding();
initAuth();
initGroupsFeature();
initGroupsView();
initNewGroup();
initScreenRubberBand();
initWhatsNew();
initBackNav();
initSwipe();

// Skeleton boot phase. With a saved session the app has real waiting to do (restore the
// token, then load groups + shared expenses), and until then the home totals/list are
// incomplete — so the views draw shimmering placeholders instead. Signed-out / local-only
// opens have nothing to wait for and show real data immediately. endBoot() is idempotent,
// keeps the skeleton up a minimum beat so a fast response doesn't flash, and has a hard cap
// so a dead network can't leave the app shimmering forever.
const BOOT_MIN_MS = 450;
const BOOT_MAX_MS = 10000;
const bootT0 = performance.now();
let bootEnding = null;
if (cloudEnabled() && hasStoredSession()) {
  state.booting = true;
  renderHomeActions(); // header shows a shimmering avatar slot right away (not an empty bar)
  setTimeout(() => endBoot(), BOOT_MAX_MS);
}
function endBoot() {
  if (!state.booting) return Promise.resolve();
  if (bootEnding) return bootEnding;
  const wait = Math.max(0, BOOT_MIN_MS - (performance.now() - bootT0));
  bootEnding = new Promise((resolve) =>
    setTimeout(() => {
      state.booting = false;
      renderHomeActions(); // skeleton avatar → real buttons
      playEnter(); // real rows rise in where the shimmer placeholders were
      render();
      refreshGroupsView();
      // The list popover may have been opened mid-boot; re-evaluate its signed-in/out gate.
      if ($('groupsOverlay').classList.contains('open') && !state.user) showGroups();
      resolve();
    }, wait),
  );
  return bootEnding;
}

// React to sign in / out: load or clear cloud data, (un)subscribe to realtime,
// update the header actions, and run personal-expense sync.
onAuthChange((user) => {
  renderHomeActions();
  renderSyncUI();
  refreshUpiButton();
  updateNotifyButton();
  if (user) {
    loadCloudData().then(endBoot).then(() => {
      maybeJoinFromLink();
      maybeOpenGroupFromLink();
      // If we pre-activated the groups screen for a ?group= restore but the group
      // turned out to be inaccessible (left it, not a member), don't strand the user
      // on an empty screen — fall back home. Only when groups is still the empty
      // active screen (no detail rendered).
      if (pendingOpen && $('groups').classList.contains('active') && !state.openGroupId) {
        pendingOpen = null;
        showHome();
      }
      // Refresh with the groups list popover open → reopen it (needs the signed-in user).
      if (pendingList) {
        pendingList = false;
        showGroups();
      }
    });
    subscribeRealtime();
    // Load the user's own profile, then: run the full-screen onboarding journey
    // if it's incomplete (name/phone missing), and refresh the menu button.
    loadMyProfile().then(() => {
      refreshUpiButton();
      renderHomeActions(); // avatar + pending dot now that profile (upi) is known
      onboardingIfNeeded(() => showHome());
    });
    // On-by-default group notifications: ask permission once + subscribe on grant.
    autoEnablePush(user).then(updateNotifyButton);
    // Run the first-login sync prompt, then introduce Groups with a one-time tip.
    onLoginSync().then(maybeShowGroupsTip);
  } else {
    unsubscribeRealtime();
    loadCloudData(); // clears cloud state when logged out
    endBoot(); // no session after all: stop shimmering, show the real (local) data
    // Signed out with a ?group= restore pending: nothing to open — don't strand the
    // user on the empty pre-activated groups screen; go home and drop the pending open.
    if (pendingOpen && $('groups').classList.contains('active') && !state.openGroupId) {
      pendingOpen = null;
      showHome();
    }
    // Signed out: no list to reopen; drop the stale ?list= so the URL is clean.
    if (pendingList) {
      pendingList = false;
      setUrlParam('list', null);
    }
  }
});

// If the app was opened via an invite link (?join=CODE), join that group now that
// we're signed in and cloud data is loaded, then open it. Runs at most once.
async function maybeJoinFromLink() {
  if (!pendingJoinCode || !state.user) return;
  const code = pendingJoinCode;
  pendingJoinCode = null; // consume it (only attempt once)
  const grp = await joinGroupByCode(code); // shows its own toast (joined / already in / not found)
  if (grp) showGroupDetail(grp.id);
}

// If a push notification was tapped (?group=ID&exp=ID, or a runtime message from the
// service worker), open that group — scrolled to the expense when one was given.
// Only opens a group the user is actually a member of (cloud data must be loaded).
function maybeOpenGroupFromLink() {
  if (!pendingOpen || !state.user) return;
  const { groupId, expId, chat, settings, via } = pendingOpen;
  if (!state.groups.some((g) => g.id === groupId)) return; // not (yet) a member; leave pending
  pendingOpen = null; // consume it
  showGroupDetail(groupId, expId || null, !!chat, { via });
  if (settings) showGroupSettings(); // refresh while on settings → back on settings
}

// Service worker relays a tapped notification while the app is already open. If cloud
// data is loaded, open immediately; otherwise stash it for maybeOpenGroupFromLink to
// pick up once loadCloudData() resolves.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type !== 'open-group') return;
    try {
      const u = new URL(event.data.url, window.location.origin);
      if (u.searchParams.get('whatsnew') === '1') {
        openWhatsNew();
        return;
      }
      const groupId = u.searchParams.get('group');
      if (!groupId) return;
      pendingOpen = { groupId, expId: u.searchParams.get('exp') || null, chat: u.searchParams.get('chat') === '1' };
      maybeOpenGroupFromLink();
    } catch {
      /* malformed url from SW — ignore */
    }
  });
}

// "Group notifications" menu toggle: shown when signed in + push supported.
// Label reflects the real subscription state; tapping toggles on/off.
async function updateNotifyButton() {
  const btn = $('notifyBtn');
  if (!btn) return;
  const show = !!state.user && pushSupported();
  // Show/hide the whole Notifications section (heading + card), not just the button.
  btn.style.display = show ? '' : 'none';
  $('notifSection').style.display = show ? '' : 'none';
  $('notifSectionLabel').style.display = show ? '' : 'none';
  if (!show) return;
  const label = $('notifyBtnLabel');
  const sw = $('notifySwitch');
  const status = pushStatus();
  if (status === 'denied') {
    // Blocked at the browser level — show it off + disabled (only browser settings can undo).
    if (label) label.textContent = 'Notifications blocked';
    sw.classList.remove('on');
    btn.classList.add('is-disabled');
    btn.disabled = true;
    return;
  }
  btn.classList.remove('is-disabled');
  btn.disabled = false;
  if (label) label.textContent = 'Group notifications';
  const on = await isSubscribed();
  sw.classList.toggle('on', on);
}
const notifyBtn = $('notifyBtn');
if (notifyBtn) {
  notifyBtn.onclick = async () => {
    if (notifyBtn.disabled) return;
    // Guard against double-taps AND show a spinner in the switch while the
    // subscribe/unsubscribe round-trip (permission prompt + push service +
    // Supabase write) is in flight.
    notifyBtn.disabled = true;
    notifyBtn.setAttribute('aria-busy', 'true');
    try {
      if (await isSubscribed()) await disablePush();
      else await enablePush(state.user);
    } finally {
      notifyBtn.removeAttribute('aria-busy');
      // Keep the menu open so the switch visibly flips in place.
      await updateNotifyButton();
    }
  };
}

// One-time coach-mark pointing at the Groups icon, shown after the first login.
function maybeShowGroupsTip() {
  if (!state.user || state.PREFS.groupsTipSeen) return;
  if (!$('groupsHdrBtn')) return; // header not showing the Groups button
  state.PREFS.groupsTipSeen = true;
  persistPrefs();
  // Small delay so it appears after the header/sync-modal settle.
  setTimeout(() => {
    showCoachmark('groupsHdrBtn', {
      title: '👥 Split expenses with friends',
      body: 'Tap here to create or join a group. Tag a shared expense to a group and it’s split automatically — everyone sees what they owe.',
      cta: 'Got it',
    });
  }, 400);
}

// After a personal-expense sync, refresh the list views.
onSynced(() => {
  render();
  if (state.filterCat) renderCategoryView();
  if ($('analytics').classList.contains('active')) renderAnalytics();
});

// Whenever cloud data (re)loads, refresh the home list and the groups view, and
// keep the add-form group picker current.
onGroupData(() => {
  render();
  if (state.filterCat) renderCategoryView();
  if ($('analytics').classList.contains('active')) renderAnalytics();
  refreshGroupsView();
  if ($('add').classList.contains('active')) renderGroupChips();
});

render();

// Refresh-restore. These run synchronously after the first paint-prep so the target
// screen becomes active WITHOUT a visible home frame in between.
//   - Personal screens (analytics/catview) depend only on local state → restore now.
//   - Groups need cloud data → we can't render the detail yet, but we pre-activate the
//     groups screen so home isn't shown as active while cloud loads; showGroupDetail
//     fills it in maybeOpenGroupFromLink() once data arrives.
if (pendingScreen && !pendingOpen) {
  const { screen, cat } = pendingScreen;
  pendingScreen = null; // consume (restore at most once)
  if (screen === 'analytics') {
    showAnalytics();
  } else if (screen === 'catview' && cat && state.CATS.some((c) => c.n === cat)) {
    showCategoryView(cat);
  }
} else if (pendingOpen && cloudEnabled()) {
  // Show the groups screen immediately (loading shell) so the user doesn't see home
  // flash before cloud data resolves. The URL already carries ?group=, so no flicker.
  // Only when cloud is enabled — otherwise there's no group to restore.
  preactivateGroups(pendingOpen.via);
  if (state.booting) showGroupSkeleton(); // placeholders until the group's data arrives
}

// A tapped "what's new" push always opens the tutorial (bypass the version gate);
// otherwise show it once if the app version changed since the user last saw it.
if (pendingWhatsNew) {
  pendingWhatsNew = false;
  openWhatsNew();
} else {
  maybeShowWhatsNew();
}

// vite-plugin-pwa: keep the app up to date automatically.
registerSW({ immediate: true });
