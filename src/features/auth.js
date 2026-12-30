// Google authentication via Supabase. Exposes the signed-in user on state.user
// and notifies the rest of the app on auth changes via a small callback list.
// When cloud is not configured, all functions are no-ops and the app stays local-only.

import { supabase, cloudEnabled } from '../supabase.js';
import { state } from '../state.js';
import { $ } from '../dom.js';
import { icon } from '../icons.js';
import { toastError } from '../toast.js';

// Listeners invoked whenever auth state changes (sign in / out / session restore).
const authListeners = [];
export const onAuthChange = (fn) => authListeners.push(fn);
const notify = () => authListeners.forEach((fn) => fn(state.user));

function setUser(session) {
  const u = session?.user || null;
  state.user = u
    ? {
        id: u.id,
        email: u.email,
        name: u.user_metadata?.full_name || u.user_metadata?.name || u.email,
        avatar: u.user_metadata?.avatar_url || null,
      }
    : null;
}

// Redirect back to the app's base path after the OAuth round-trip.
const redirectTo = () => window.location.origin + import.meta.env.BASE_URL;

export async function signInWithGoogle() {
  if (!cloudEnabled()) return;
  await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: redirectTo() },
  });
}

export async function signOut() {
  if (!cloudEnabled()) return;
  await supabase.auth.signOut();
}

// Render the auth row inside the menu sheet: the signed-in identity + sign-out,
// a Google sign-in button when logged out, or a note when cloud isn't configured.
function renderAuthUI() {
  const box = $('authBox');
  if (!box) return;
  if (!cloudEnabled()) {
    box.innerHTML = '<div class="auth-note">Cloud backend not configured — group features are unavailable.</div>';
    return;
  }
  if (state.user) {
    box.innerHTML = `
      <div class="profile-card">
        ${state.user.avatar ? `<img src="${state.user.avatar}" alt=""/>` : `<span class="avatar-fallback">${(state.user.name || '?').charAt(0).toUpperCase()}</span>`}
        <div class="profile-meta">
          <div class="profile-name">${state.user.name || 'Signed in'}</div>
          <div class="profile-email">${state.user.email || ''}</div>
        </div>
        <button class="hdr-btn" id="signOutBtn">${icon.logout({ size: 16 })}<span>Sign out</span></button>
      </div>`;
    $('signOutBtn').onclick = signOut;
  } else {
    box.innerHTML = `<button class="google-btn" id="signInBtn">${icon.google()}<span>Sign in with Google</span></button>`;
    $('signInBtn').onclick = signInWithGoogle;
  }
}

// True when Supabase has a persisted session in localStorage (key looks like
// `sb-<ref>-auth-token`). Lets us show the "signing you back in…" hint only when
// there's genuinely a session to restore, not for first-time / logged-out users.
export function hasStoredSession() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('sb-') && k.endsWith('-auth-token') && localStorage.getItem(k)) return true;
    }
  } catch {
    /* localStorage blocked — assume none */
  }
  return false;
}

function showRestoring(on) {
  const el = $('authRestoring');
  if (el) el.classList.toggle('show', on);
}

// A failed OAuth round-trip comes back as ?error=…&error_description=… (or in the #hash).
// Tell the user, and strip those params so a reload doesn't repeat the message.
function consumeAuthError() {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const desc = url.searchParams.get('error_description') || hash.get('error_description');
  const code = url.searchParams.get('error_code') || hash.get('error_code') || url.searchParams.get('error') || hash.get('error');
  if (!desc && !code) return;
  ['error', 'error_code', 'error_description'].forEach((k) => url.searchParams.delete(k));
  if (hash.has('error') || hash.has('error_description')) url.hash = '';
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  const expired = code === 'bad_oauth_state' || /state/i.test(desc || '');
  toastError(expired ? 'Sign-in timed out. Please tap Login and try again.' : `Sign-in didn’t complete: ${desc || code}`);
}

export function initAuth() {
  renderAuthUI(); // initial paint (logged-out / not-configured)
  if (!cloudEnabled()) return;
  consumeAuthError();

  // Restore any existing session and react to future changes. Show a brief
  // top-strip indicator while getSession() resolves the stored token, so the
  // app doesn't look logged-out during the wait on a cold open.
  const restoring = hasStoredSession();
  if (restoring) showRestoring(true);
  supabase.auth.getSession().then(({ data }) => {
    setUser(data.session);
    renderAuthUI();
    notify();
    if (restoring) showRestoring(false);
  });

  supabase.auth.onAuthStateChange((_event, session) => {
    setUser(session);
    renderAuthUI();
    notify();
    showRestoring(false);
  });
}
