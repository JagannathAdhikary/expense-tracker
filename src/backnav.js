// Device / browser Back button support.
//
// The app is a single page, so by default the system Back leaves it entirely. This keeps ONE extra
// history entry ("guard") ahead of the app's base entry whenever something is open (a screen other
// than home, a sheet, a dialog, a wheel). Pressing Back pops the guard → we get a `popstate`, close
// the topmost thing exactly as its on-screen control would (clicking the same Back / Close button),
// and re-arm the guard if anything is still open. With nothing open (home, nothing showing) Back
// exits normally. Only ever pushState (synchronous) — never history.back() after UI actions — so
// there are no async races with the app's own navigation.
// To remove: delete this file, its init call in main.js, and `closeWheel` in wheelPicker.js.

import { $ } from './dom.js';
import { closeWheel } from './views/wheelPicker.js';

const LAYER = '.modal, .overlay, .split-dlg, .wheel, .hero-crew';
const SCREEN_BACK = {
  catview: 'catbackbtn',
  analytics: 'anBackBtn',
  groups: 'groupsBackBtn',
  groupSettings: 'gsBackBtn',
  newGroup: 'ngBackBtn',
  add: 'backbtn',
};

const layers = []; // open sheets/dialogs/wheels, oldest first
function track(el) {
  const open = el.classList.contains('open');
  const i = layers.indexOf(el);
  if (open && i < 0) layers.push(el);
  else if (!open && i >= 0) layers.splice(i, 1);
}

const screenId = () => document.querySelector('.screen.active')?.id || 'home';
const onboarding = () => $('onboarding')?.classList.contains('active');
const isOpen = () => layers.length > 0 || (screenId() !== 'home' && !onboarding());

function ensureGuard() {
  if (!isOpen() && !onboarding()) return;
  if (history.state?.guard) return;
  try {
    history.pushState({ ...(history.state || {}), guard: true }, '');
  } catch {
    /* no history API — Back just behaves natively */
  }
}

// A modal's own "dismiss" control: its close icon, else the first visible secondary button.
function dismissModal(el) {
  const visible = (b) => b.offsetParent !== null && !b.disabled;
  const btn =
    [...el.querySelectorAll('.sheet-close')].find(visible) ||
    [...el.querySelectorAll('.modal-actions button:not(.primary)')].find(visible) ||
    [...el.querySelectorAll('button')].find((b) => visible(b) && /^(close|cancel|skip|done|not now|got it)/i.test(b.textContent.trim()));
  if (btn) btn.click();
  else el.classList.remove('open');
}

// Close whatever is on top. Returns false when nothing was open (we're at the root).
function closeTop() {
  const el = layers[layers.length - 1];
  if (el) {
    if (el.classList.contains('wheel')) closeWheel(true);
    else if (el.classList.contains('split-dlg')) $('splitDlgBack').click();
    else if (el.classList.contains('overlay')) (el.querySelector('.sheet-close') || { click: () => el.classList.remove('open') }).click();
    else dismissModal(el);
    return true;
  }
  const id = screenId();
  const back = SCREEN_BACK[id] && $(SCREEN_BACK[id]);
  if (back) {
    back.click();
    return true;
  }
  return false;
}

export function initBackNav() {
  document.querySelectorAll(LAYER).forEach(track);
  new MutationObserver((muts) => {
    muts.forEach((m) => m.target.matches?.(LAYER) && track(m.target));
    ensureGuard();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'], subtree: true });
  // Pushes made without a recent tap can be skipped by the browser's back; re-arm on the first touch.
  document.addEventListener('pointerdown', ensureGuard, { capture: true, passive: true });

  window.addEventListener('popstate', () => {
    if (onboarding()) return ensureGuard(); // no way out of onboarding by Back
    if (closeTop()) setTimeout(ensureGuard, 0); // still something open? keep Back handled
    else history.back(); // root: let Back leave the app (the guard was the entry we just popped)
  });
}
