// Search helpers for the add-expense "Split with" dialog. Pure + DOM-free.
//
// topMatch() picks the single best group/friend for what's been typed (used for the grey
// inline auto-complete, and for Enter). Prefix matches beat "contains" matches; groups beat
// friends on a tie. highlight() wraps the matched part of a name in <mark> (HTML-escaped).

import { matchFriends } from './friends.js';

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Name with the first case-insensitive occurrence of `q` marked. Always returns safe HTML.
export function highlight(name, q) {
  const n = String(name ?? '');
  const t = String(q ?? '').trim();
  if (!t) return esc(n);
  const i = n.toLowerCase().indexOf(t.toLowerCase());
  if (i < 0) return esc(n);
  return esc(n.slice(0, i)) + '<mark>' + esc(n.slice(i, i + t.length)) + '</mark>' + esc(n.slice(i + t.length));
}

// groups: [{id,name}], friends: [{id,name,phone}]. Returns { kind, id, name, prefix } or null.
// `prefix` is true when the name STARTS with the query (so the rest can be auto-completed).
export function topMatch({ q, groups = [], friends = [] }) {
  const t = String(q ?? '').trim().toLowerCase();
  if (!t) return null;
  const digits = t.replace(/\D/g, '');
  if (digits.length >= 10) {
    const f = matchFriends(friends, q)[0];
    return f ? { kind: 'friend', id: f.id, name: f.name, prefix: false } : null;
  }
  const starts = (x) => String(x.name || '').toLowerCase().startsWith(t);
  const has = (x) => String(x.name || '').toLowerCase().includes(t);
  const g1 = groups.find(starts);
  if (g1) return { kind: 'group', id: g1.id, name: g1.name, prefix: true };
  const f1 = friends.find(starts);
  if (f1) return { kind: 'friend', id: f1.id, name: f1.name, prefix: true };
  const g2 = groups.find(has);
  if (g2) return { kind: 'group', id: g2.id, name: g2.name, prefix: false };
  const f2 = friends.find(has);
  if (f2) return { kind: 'friend', id: f2.id, name: f2.name, prefix: false };
  return null;
}

// The part of the matched name still to be typed, for the grey ghost text ('' when none).
export function completionFor(q, match) {
  if (!match?.prefix) return '';
  const typed = String(q ?? '');
  return match.name.slice(typed.length);
}

// Names of the real (non-direct) groups a friend shares with the user, for the row's subtitle.
export function sharedGroupNames(friendId, groups) {
  return groups.filter((g) => !g.direct && (g.members || []).some((m) => m.id === friendId)).map((g) => g.name);
}
