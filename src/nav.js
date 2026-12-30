// Tiny screen navigation stack so every back button returns to the ACTUAL previous
// screen instead of hardcoding "home". Screens are the top-level <div class="screen">
// ids: home, catview, analytics, groups, add.
//
// Usage: call navTo('analytics') when entering a screen (it records where you came
// from), and navBack() from a back button (pops to the previous screen). Screen
// setup (state.filterCat, state.openGroupId, renders) is still done by the existing
// show*() functions — nav.js only owns which screen is visible + the history.

import { $ } from './dom.js';
import { setNavDirection } from './motion.js';
import { state } from './state.js';

const SCREENS = ['home', 'catview', 'analytics', 'groups', 'add', 'newGroup', 'groupSettings'];
// Screens visited, oldest first; last = current. Each entry is { id, via } where `via`
// optionally names a non-screen surface (an overlay such as the groups list popover)
// the user came THROUGH to reach that screen. Back out of the entry reopens it, so Back
// always lands on the real previous surface, not on whatever screen sits beneath it.
const stack = [];
const top = () => stack[stack.length - 1];
let onReturnVia = null;
// Registered by the view that owns the overlay (avoids nav.js importing views).
export function setReturnViaHandler(fn) {
  onReturnVia = fn;
}

// Screens worth restoring after a page refresh. Transient/modal-ish screens (add,
// newGroup, groupSettings) are deliberately NOT persisted — a refresh mid-edit should
// land you on the stable screen behind them, not re-open a half-filled form.
const RESTORABLE = new Set(['catview', 'analytics', 'groups', 'groupSettings']);

// Mirror the current screen into the URL (via replaceState — no new history entry) so a
// refresh can re-enter it. `home` is the root: it carries no params, so reloading home
// (or anywhere non-restorable) gives a clean URL. The boot parser in main.js reads these
// back. We reuse the existing ?group= deep-link param so group restore and push deep-links
// share one path; ?screen= covers the month-scoped personal screens.
// Per-screen extras (e.g. the open Chat tab) contributed by the owning view.
let urlExtras = () => ({});
export function setUrlExtras(fn) {
  urlExtras = fn;
}
const OWNED_PARAMS = ['screen', 'cat', 'group', 'settings', 'tab', 'from'];

function syncUrl(id) {
  try {
    const url = new URL(window.location.href);
    const p = url.searchParams;
    // When pre-activating the groups screen on boot, openGroupId isn't set yet but the
    // URL already carries the ?group= we're restoring — leave it untouched in that one
    // case so the URL doesn't flicker. Every other transition rewrites cleanly.
    if (id === 'groups' && !state.openGroupId && p.get('group')) return;
    OWNED_PARAMS.forEach((k) => p.delete(k));
    if ((id === 'groups' || id === 'groupSettings') && state.openGroupId) {
      p.set('group', state.openGroupId);
      if (id === 'groupSettings') p.set('settings', '1');
      // Remember a "came via the list" origin so Back still reopens it after a refresh.
      const via = stack.find((e) => e.id === 'groups')?.via;
      if (via) p.set('from', via);
      Object.entries(urlExtras(id) || {}).forEach(([k, v]) => p.set(k, v));
    } else if (id === 'catview' && state.filterCat) {
      p.set('screen', 'catview');
      p.set('cat', state.filterCat);
    } else if (RESTORABLE.has(id) && id !== 'groups' && id !== 'groupSettings') {
      p.set('screen', id);
    }
    writeUrl(url);
  } catch {
    /* malformed URL / no history — navigation still works, just not restorable */
  }
}

function writeUrl(url) {
  const qs = url.searchParams.toString();
  window.history.replaceState(window.history.state || {}, '', url.pathname + (qs ? '?' + qs : '') + url.hash);
}

// Set/clear one standalone param (e.g. ?list=1 while the groups list popover is open).
export function setUrlParam(key, value) {
  try {
    const url = new URL(window.location.href);
    if (value == null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
    writeUrl(url);
  } catch {
    /* ignore */
  }
}

// Re-sync the URL for the current screen (e.g. after the group Chat tab toggles).
export function refreshUrl() {
  syncUrl(currentScreen());
}

// Remembered window scroll position per screen. Screens are display:none when
// inactive and the WINDOW scrolls, so the position is lost on switch unless we save
// and restore it. Lets Back return you to exactly where you were (e.g. open Add from
// a scrolled-down home, then Back → you're still scrolled down, not yanked to top).
const scrollByScreen = {};

// The screen currently marked active in the DOM (source of truth on first use).
function currentScreen() {
  return SCREENS.find((id) => $(id).classList.contains('active')) || 'home';
}

// Switch the visible screen. `restore`:
//   - false (default, forward nav) -> the destination starts at the top.
//   - true  (back nav)             -> the destination's remembered scroll is restored.
// Either way, the OUTGOING screen's scroll position is saved first so a later return
// to it can be restored.
function activate(id, { restore = false } = {}) {
  const from = currentScreen();
  if (from) scrollByScreen[from] = window.scrollY;

  SCREENS.forEach((s) => $(s).classList.remove('active'));
  $(id).classList.add('active');

  const y = restore ? scrollByScreen[id] || 0 : 0;
  window.scrollTo(0, y);
  // The back-to-top button (home only) shouldn't linger when we land at the top; the
  // home scroll listener re-shows it once scrolled down (or immediately if restored deep).
  const toTop = $('toTopBtn');
  if (toTop && y === 0) toTop.classList.remove('show');

  syncUrl(id);
}

// Go to `id`, remembering the screen we're leaving so navBack() can return to it.
// Forward navigation: the destination opens at the top. Pass { replace:true } to swap
// the current entry instead of stacking (e.g. a save shouldn't leave Add on the stack).
// `via` records an overlay we came through (see stack comment); on replace it is kept
// from the entry being replaced unless given explicitly.
export function navTo(id, { replace = false, via } = {}) {
  const from = currentScreen();
  if (stack.length === 0) stack.push({ id: from, via: null }); // seed with wherever we started
  if (replace) {
    top().id = id;
    if (via !== undefined) top().via = via;
  } else if (top().id !== id) stack.push({ id, via: via || null });
  setNavDirection('fwd');
  activate(id);
}

// Pop to the previous screen and RESTORE its scroll position (you return to where you
// were). Returns the id navigated to, defaulting to 'home' when the stack is empty.
// If the screen we left was reached through an overlay (e.g. the groups list), reopen it.
export function navBack() {
  const left = stack.length > 1 ? stack.pop() : null;
  const to = top()?.id || 'home';
  setNavDirection('back');
  activate(to, { restore: true });
  if (left?.via && onReturnVia) onReturnVia(left.via);
  return to;
}

// Reset the stack to a single screen (used by showHome to make home the root). Starts
// at the top and forgets any remembered position for it.
export function navReset(id = 'home') {
  stack.length = 0;
  stack.push({ id, via: null });
  scrollByScreen[id] = 0;
  setNavDirection('root');
  activate(id);
}

// The id of the screen a back action would return to (without navigating).
export function navPrev() {
  return stack.length > 1 ? stack[stack.length - 2].id : 'home';
}

// Boot-time pre-activation: make the groups screen visible immediately on refresh
// (seeding the stack as home → groups so Back still returns to where it came from)
// BEFORE the group's cloud data arrives. Avoids a home flash while cloud data loads for
// a restored group; showGroupDetail fills the panes a moment later.
export function preactivateGroups(via = null) {
  stack.length = 0;
  stack.push({ id: 'home', via: null }, { id: 'groups', via });
  setNavDirection('root');
  activate('groups');
}
