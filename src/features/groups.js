// Groups data layer + management sheet: create a group, join by invite code,
// list the user's groups and members, and load group expenses + splits.
// All functions are safe no-ops when cloud is not configured / user is logged out.

import { supabase, cloudEnabled } from '../supabase.js';
import { state } from '../state.js';
import { $ } from '../dom.js';
import { toastError, toastSuccess, toastInfo } from '../toast.js';
import { netBetween } from '../split.js';
import { simplifyOffBlocked, isSimplifyLockedError, SIMPLIFY_LOCKED_MSG } from '../simplifyGuard.js';
import { booksClosable } from '../simplifiedSettle.js';
import { initialSplitRows, canManageExpense, loggedBy } from '../payer.js';
import { fmt } from '../format.js';
import { preloadImages } from '../imgutil.js';
import { normalizeTime, isMissingSpentAt, stripSpentAt } from '../spenttime.js';

// Callbacks fired after cloud data (groups/expenses/splits) is (re)loaded.
const dataListeners = [];
export const onGroupData = (fn) => dataListeners.push(fn);
const notifyData = () => dataListeners.forEach((fn) => fn());

// Fire-and-forget Web Push to a group's other members via the notify-group Edge
// Function. Best-effort: a failure (offline, push not configured, function down)
// must never block or fail the mutation that triggered it — hence the .catch().
// `opts` may carry { expId, title, recipientIds } (see the function's header).
//
// Direct-split containers (g.direct) are hidden plumbing, not real groups, so their
// lifecycle events (create/rename/delete) would be meaningless noise — those are
// suppressed by the callers. Expense/settle events on a direct split DO notify (the
// other person genuinely needs to know about the money).
function notifyGroup(type, groupId, body, opts = {}) {
  if (!cloudEnabled() || !state.user || !groupId || !body) return;
  const payload = { type, groupId, body };
  if (opts.expId) payload.expId = opts.expId;
  if (opts.title) payload.title = opts.title;
  if (opts.recipientIds) payload.recipientIds = opts.recipientIds;
  supabase.functions.invoke('notify-group', { body: payload }).catch((e) => console.warn('notify-group invoke failed', e));
}

// The current user's display name for notification bodies ("You" is never right for
// the OTHER members reading it).
const meName = () => state.user?.name || 'Someone';
// A member's display name in a group (for notification bodies).
const memberNameIn = (groupId, uid) => state.groups.find((g) => g.id === groupId)?.members.find((m) => m.id === uid)?.name || 'someone';

// Push for a new / edited expense. When it was logged on someone's behalf the payer gets
// their own message ("… added ₹900 you paid") and everyone else hears who paid.
function notifyExpense(type, groupId, { amount, description, payerId, expId }) {
  const verb = type === 'expense_edit' ? 'updated' : 'added';
  const label = description ? ` — ${description}` : '';
  const me = state.user?.id;
  if (!payerId || payerId === me) {
    notifyGroup(type, groupId, `${meName()} ${verb} ${fmt(amount)} in ${grpName(groupId)}${label}`, { expId });
    return;
  }
  notifyGroup(type, groupId, `${meName()} ${verb} ${fmt(amount)} you paid in ${grpName(groupId)}${label}`, { expId, recipientIds: [payerId] });
  const others = (state.groups.find((g) => g.id === groupId)?.members || []).map((m) => m.id).filter((id) => id !== me && id !== payerId);
  if (others.length) notifyGroup(type, groupId, `${meName()} ${verb} ${fmt(amount)} paid by ${memberNameIn(groupId, payerId)} in ${grpName(groupId)}${label}`, { expId, recipientIds: others });
}

// A group's stored name for a body string (falls back gracefully).
const grpName = (groupId) => state.groups.find((g) => g.id === groupId)?.name || 'a group';
// Whether a group is a hidden direct-split container (suppress lifecycle pushes).
const isDirectGroup = (groupId) => !!state.groups.find((g) => g.id === groupId)?.direct;

// Short, human-friendly invite code (no ambiguous chars). Not security-sensitive
// beyond acting as a shared secret handle.
function makeInviteCode(len = 6) {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  const rnd = new Uint32Array(len);
  crypto.getRandomValues(rnd);
  for (let i = 0; i < len; i++) out += alphabet[rnd[i] % alphabet.length];
  return out;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

// Load everything the signed-in user can see: their groups (+ members), the
// expenses in those groups, and all splits for those expenses. Populates state.
export async function loadCloudData() {
  if (!cloudEnabled() || !state.user) {
    state.groups = [];
    state.groupExpenses = [];
    state.mySplits = [];
    state.settlements = [];
    notifyData();
    return;
  }

  // Groups I'm a member of. Filter to MY membership rows: RLS lets co-members see
  // each other, so an unfiltered select returns one row per member of each group
  // (which would make a group appear multiple times in the list).
  const { data: memberships, error: mErr } = await supabase.from('group_members').select('group_id, role, groups(id, name, invite_code, icon, color, retired_at, photo_url, simplify_debts, is_direct)').eq('user_id', state.user.id);
  if (mErr) {
    console.error('load groups failed', mErr);
    return;
  }
  const groupIds = memberships.map((m) => m.group_id);

  // Members of those groups, joined to profiles for display.
  let membersByGroup = {};
  if (groupIds.length) {
    const { data: mem } = await supabase.from('group_members').select('group_id, user_id, profiles(id, display_name, avatar_url, upi_id, phone)').in('group_id', groupIds);
    (mem || []).forEach((row) => {
      (membersByGroup[row.group_id] ||= []).push({
        id: row.user_id,
        name: row.profiles?.display_name || 'Member',
        avatar: row.profiles?.avatar_url || null,
        upi: row.profiles?.upi_id || null,
        phone: row.profiles?.phone || null,
      });
    });
  }

  state.groups = memberships.map((m) => ({
    id: m.groups.id,
    name: m.groups.name,
    invite_code: m.groups.invite_code,
    icon: m.groups.icon || null,
    color: m.groups.color || null,
    photo: m.groups.photo_url || null,
    retired: !!m.groups.retired_at, // read-only when retired (no add / no settle)
    simplifyDebts: !!m.groups.simplify_debts, // group-wide: minimize number of repayments
    direct: !!m.groups.is_direct, // hidden direct-split container (not a real group)
    role: m.role,
    members: membersByGroup[m.group_id] || [],
  }));

  // Expenses in those groups + their splits.
  if (groupIds.length) {
    const { data: exps } = await supabase.from('group_expenses').select('*').in('group_id', groupIds).order('spent_on', { ascending: false });
    state.groupExpenses = exps || [];
    const expIds = state.groupExpenses.map((e) => e.id);
    if (expIds.length) {
      const { data: splits } = await supabase.from('expense_splits').select('*').in('expense_id', expIds);
      state.mySplits = splits || [];
    } else {
      state.mySplits = [];
    }
    const { data: setts } = await supabase.from('settlements').select('*').in('group_id', groupIds);
    state.settlements = setts || [];
  } else {
    state.groupExpenses = [];
    state.mySplits = [];
    state.settlements = [];
  }

  notifyData();

  // Warm remote group photos + member avatars so covers/tiles/avatars appear immediately
  // instead of popping in late (best-effort; themes are inline data-URIs and need no warm-up).
  preloadImages(state.groups.flatMap((g) => [g.photo, ...g.members.map((m) => m.avatar)]));
}

// ---------------------------------------------------------------------------
// Group chat (text messages) + presence.
//
// Messages are lazy-loaded per group (not part of the heavy loadCloudData path)
// and updated live via a granular realtime INSERT handler — no full reload, so
// chat stays snappy. Presence tracks who is currently VIEWING a group's chat, so
// a sent message pushes only to members who are NOT looking (offline-for-chat).
// ---------------------------------------------------------------------------

// Callbacks fired when a new chat message arrives (realtime INSERT). The view
// uses this to append a bubble / bump the unread badge.
const messageListeners = [];
export const onMessage = (fn) => messageListeners.push(fn);
// Fired when one of OUR messages changes delivery state ('sending' → 'sent' | 'failed'), or is discarded.
const statusListeners = [];
export const onMessageStatus = (fn) => statusListeners.push(fn);
const emitStatus = (msg) => statusListeners.forEach((fn) => fn(msg));

// Presence channels keyed by group id, plus the current member-id set present in
// each. Joined when a group's chat opens, left when it closes.
const presenceChannels = {};
const presentByGroup = {};

// Load a group's most recent messages (capped) for a fast open. We fetch the
// NEWEST `MESSAGE_PAGE` rows (descending + limit) then reverse to oldest-first,
// since the chat renders top-to-bottom and scrolls to the bottom. New messages
// arrive live via the realtime INSERT handler, so this only bounds the backfill.
const MESSAGE_PAGE = 50;
export async function loadMessages(groupId) {
  if (!cloudEnabled() || !state.user || !groupId) return [];
  const { data, error } = await supabase
    .from('group_messages')
    .select('*')
    .eq('group_id', groupId)
    .order('created_at', { ascending: false })
    .limit(MESSAGE_PAGE);
  if (error) {
    console.warn('load messages failed', error);
    return state.groupMessages[groupId] || [];
  }
  const loaded = (data || []).reverse();
  // Keep our own not-yet-delivered messages (sending / failed) so a reload doesn't swallow them.
  const unsent = (state.groupMessages[groupId] || []).filter((m) => m._status && m._status !== 'sent' && !loaded.some((x) => x.id === m.id));
  state.groupMessages[groupId] = [...loaded, ...unsent];
  return state.groupMessages[groupId];
}

// Send a message with an instant local echo. The bubble is created (and listeners told) BEFORE any
// network call, with a client-generated id; delivery then runs in the background, one message at a
// time so rapid sends keep their order. Returns the local message (or null if nothing to send).
// The realtime INSERT echo carries the same id, so it dedups (and confirms delivery sooner).
let sendChain = Promise.resolve();
const newId = () =>
  globalThis.crypto?.randomUUID?.() ||
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });

export function sendMessage(groupId, rawBody) {
  if (!cloudEnabled() || !state.user || !groupId) return null;
  const body = (rawBody || '').trim().slice(0, 2000);
  if (!body) return null;
  const msg = { id: newId(), group_id: groupId, sender_id: state.user.id, body, created_at: new Date().toISOString(), _status: 'sending' };
  (state.groupMessages[groupId] ||= []).push(msg);
  messageListeners.forEach((fn) => fn(msg)); // paints now
  enqueueDelivery(msg);
  return msg;
}

function enqueueDelivery(msg) {
  sendChain = sendChain.then(() => deliver(msg)).catch(() => {});
}

async function deliver(msg) {
  if (msg._status === 'sent') return; // the realtime echo already confirmed it
  const { error } = await supabase.from('group_messages').insert({ id: msg.id, group_id: msg.group_id, sender_id: msg.sender_id, body: msg.body });
  // 23505 = duplicate id: an earlier attempt actually landed, so it counts as delivered.
  if (error && error.code !== '23505') {
    msg._status = 'failed';
    emitStatus(msg);
    return;
  }
  if (msg._status !== 'sent') {
    msg._status = 'sent';
    emitStatus(msg);
  }
  // Notify only members who aren't currently in this chat (offline for chat).
  const present = presentByGroup[msg.group_id] || new Set();
  const offline = (state.groups.find((g) => g.id === msg.group_id)?.members || [])
    .map((m) => m.id)
    .filter((id) => id !== state.user.id && !present.has(id));
  if (offline.length) {
    notifyGroup('chat_message', msg.group_id, `${meName()}: ${msg.body}`, { recipientIds: offline, chat: true });
  }
}

// Try a failed message again (same id, so a half-landed first attempt can't duplicate).
export function retryMessage(groupId, id) {
  const msg = (state.groupMessages[groupId] || []).find((m) => m.id === id);
  if (!msg || msg._status !== 'failed') return;
  msg._status = 'sending';
  emitStatus(msg);
  enqueueDelivery(msg);
}

// Drop a message that never went out.
export function discardMessage(groupId, id) {
  const list = state.groupMessages[groupId] || [];
  const i = list.findIndex((m) => m.id === id && m._status === 'failed');
  if (i < 0) return;
  const [msg] = list.splice(i, 1);
  msg._status = 'discarded';
  emitStatus(msg);
}

// Join a group's chat presence channel: track ourselves as present and keep the
// live set of present member ids in memory (used to compute offline push targets).
export function joinChatPresence(groupId) {
  if (!cloudEnabled() || !state.user || !groupId || presenceChannels[groupId]) return;
  const uid = state.user.id;
  presentByGroup[groupId] = new Set([uid]);
  const ch = supabase.channel('chat-presence-' + groupId, { config: { presence: { key: uid } } });
  const sync = () => {
    const st = ch.presenceState();
    presentByGroup[groupId] = new Set(Object.keys(st));
  };
  ch.on('presence', { event: 'sync' }, sync)
    .on('presence', { event: 'join' }, sync)
    .on('presence', { event: 'leave' }, sync)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') ch.track({ at: Date.now() });
    });
  presenceChannels[groupId] = ch;
}

// Leave a group's chat presence channel (untrack + remove).
export function leaveChatPresence(groupId) {
  const ch = presenceChannels[groupId];
  if (!ch) return;
  try {
    ch.untrack();
  } catch {
    /* channel may already be closing */
  }
  supabase.removeChannel(ch);
  delete presenceChannels[groupId];
  delete presentByGroup[groupId];
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export async function createGroup(name, memberIds = [], opts = {}) {
  if (!cloudEnabled() || !state.user) return null;
  const invite_code = makeInviteCode();
  const row = { name, invite_code, created_by: state.user.id };
  if (opts.icon) row.icon = opts.icon;
  if (opts.color) row.color = opts.color;
  if (opts.photoUrl) row.photo_url = opts.photoUrl;
  if (opts.isDirect) row.is_direct = true;
  const { data: grp, error } = await supabase.from('groups').insert(row).select().single();
  if (error) {
    toastError('Could not create group: ' + error.message);
    return null;
  }
  // Add the creator as owner FIRST (satisfies members_insert's `user_id = auth.uid()`),
  // then add friends in a second insert — by then is_group_member(group_id) is true for
  // the creator, so the "member may add others" branch of the policy passes. Doing both
  // in one multi-row insert fails the friend rows (the creator row isn't visible to the
  // policy check within the same statement).
  const { error: ownErr } = await supabase.from('group_members').insert({ group_id: grp.id, user_id: state.user.id, role: 'owner' });
  if (ownErr) {
    toastError('Could not create group: ' + ownErr.message);
    return null;
  }
  const friendRows = [];
  for (const uid of memberIds) {
    if (uid && uid !== state.user.id) friendRows.push({ group_id: grp.id, user_id: uid, role: 'member' });
  }
  if (friendRows.length) {
    const { error: mErr } = await supabase.from('group_members').insert(friendRows);
    if (mErr) toastError('Group created, but adding some members failed: ' + mErr.message);
  }
  await loadCloudData();
  // Tell the added members about the new group (real groups only — direct-split
  // containers are hidden plumbing). Server resolves recipients from group_members.
  if (!opts.isDirect) notifyGroup('group_create', grp.id, `${meName()} added you to “${name}”`, { title: name });
  return grp;
}

// Find (or create) the hidden "direct split" container for the current user + the
// given friends. Reuses an existing direct container whose member set is EXACTLY those
// users, so repeat splits with the same people don't spawn duplicates. Returns the
// container's group id, or null on failure. `friendIds` excludes the current user.
export async function findOrCreateDirectSplit(friendIds) {
  if (!cloudEnabled() || !state.user) return null;
  const uid = state.user.id;
  const wanted = new Set([uid, ...friendIds.filter((id) => id && id !== uid)]);
  // Reuse an existing direct container with the same exact membership.
  const existing = state.groups.find((g) => {
    if (!g.direct) return false;
    const ids = new Set((g.members || []).map((m) => m.id));
    return ids.size === wanted.size && [...wanted].every((id) => ids.has(id));
  });
  if (existing) return existing.id;
  // Store a neutral placeholder — a direct split's shown name is derived per-viewer
  // (each person sees the OTHER members) via groupDisplayName(), never this string.
  const grp = await createGroup('Direct split', friendIds, { isDirect: true });
  return grp ? grp.id : null;
}

// The name to SHOW for a group/direct split, from the current user's perspective.
// Real groups use their stored name. A direct split has no shared name (that would
// bake in one person's viewpoint), so we build it from the OTHER members: the first
// member's full name, plus "+N" for any beyond it. Plain-string form (for titles /
// aria); use directNameParts() where the "+N" must survive truncation.
export function groupDisplayName(g) {
  const p = directNameParts(g);
  return p.extra ? `${p.name} +${p.extra}` : p.name;
}

// Structured form: { name, extra } so callers can render a truncatable name span
// plus a fixed "+N" span (e.g. "Jagannath Ad… +2"). N is the TOTAL count of other
// members (so a 2-person split shows "B +1"; 3-person shows "B +2"). extra is 0 only
// for a non-direct group.
export function directNameParts(g) {
  if (!g) return { name: 'Group', extra: 0 };
  if (!g.direct) return { name: g.name, extra: 0 };
  const uid = state.user?.id;
  const others = (g.members || []).filter((m) => m.id !== uid).map((m) => m.name || 'Member');
  if (!others.length) return { name: 'Direct split', extra: 0 };
  return { name: others[0], extra: others.length };
}

// Look up a registered user by exact mobile number (via the SECURITY DEFINER RPC).
// Returns { id, name, avatar } or null. Used to add non-friends by number.
export async function findUserByPhone(phone) {
  if (!cloudEnabled() || !state.user) return null;
  const { data, error } = await supabase.rpc('find_user_by_phone', { p_phone: phone });
  if (error) {
    console.warn('find_user_by_phone failed', error);
    return null;
  }
  const row = Array.isArray(data) ? data[0] : data;
  return row ? { id: row.id, name: row.display_name || 'Member', avatar: row.avatar_url || null } : null;
}

// Save a group's photo URL (any member). Clears icon so the photo takes over.
export async function setGroupPhoto(groupId, photoUrl) {
  if (!cloudEnabled() || !state.user) return false;
  const { error } = await supabase.from('groups').update({ photo_url: photoUrl }).eq('id', groupId);
  if (error) {
    toastError('Could not save group photo: ' + error.message);
    return false;
  }
  await loadCloudData();
  return true;
}

// Upload an image File to the group-icons storage bucket; returns its public URL
// (or null on failure). `key` is a stable-ish path (group id or a temp uuid).
export async function uploadGroupImage(file, key) {
  if (!cloudEnabled() || !state.user || !file) return null;
  const ext = (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  const path = `${key}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('group-icons').upload(path, file, { upsert: true, contentType: file.type });
  if (error) {
    toastError('Could not upload image: ' + error.message);
    return null;
  }
  const { data } = supabase.storage.from('group-icons').getPublicUrl(path);
  return data?.publicUrl || null;
}

// Friends = people you already share any (non-retired or retired) group with.
// Deduped by id, excluding yourself and anyone already in `excludeGroupId`.
export function myFriends(excludeGroupId = null) {
  if (!state.user) return [];
  const inExcluded = new Set(
    excludeGroupId ? (state.groups.find((g) => g.id === excludeGroupId)?.members || []).map((m) => m.id) : [],
  );
  const byId = new Map();
  for (const g of state.groups) {
    for (const m of g.members || []) {
      if (m.id === state.user.id || inExcluded.has(m.id)) continue;
      if (!byId.has(m.id)) byId.set(m.id, { id: m.id, name: m.name, phone: m.phone || null, avatar: m.avatar || null });
    }
  }
  return [...byId.values()];
}

// Add an existing user (a friend) to a group. Allowed by RLS for any member.
export async function addMemberToGroup(groupId, userId) {
  if (!cloudEnabled() || !state.user) return false;
  const { error } = await supabase.from('group_members').insert({ group_id: groupId, user_id: userId, role: 'member' });
  if (error) {
    if (error.code === '23505') {
      toastInfo('Already in the group.');
    } else {
      toastError('Could not add member: ' + error.message);
      return false;
    }
  }
  await loadCloudData();
  // Notify the group that a member was added (skip hidden direct-split containers).
  if (!isDirectGroup(groupId)) {
    const added = state.groups.find((g) => g.id === groupId)?.members.find((m) => m.id === userId);
    const who = added?.name || 'a new member';
    notifyGroup('member_add', groupId, `${meName()} added ${who} to ${grpName(groupId)}`);
  }
  return true;
}

export async function joinGroupByCode(code) {
  if (!cloudEnabled() || !state.user) return null;
  const { data: grp, error } = await supabase.from('groups').select('id, name').eq('invite_code', code.trim().toUpperCase()).maybeSingle();
  if (error || !grp) {
    toastError('No group found with that code.');
    return null;
  }
  // Already a member? Tell them, don't silently "join" again.
  if (state.groups.some((g) => g.id === grp.id)) {
    toastInfo(`You're already in "${grp.name}".`);
    return null;
  }
  const { error: jErr } = await supabase.from('group_members').insert({ group_id: grp.id, user_id: state.user.id, role: 'member' });
  if (jErr) {
    // Unique-violation = already a member (race / stale state).
    if (jErr.code === '23505') {
      toastInfo(`You're already in "${grp.name}".`);
      await loadCloudData();
      return null;
    }
    toastError('Could not join: ' + jErr.message);
    return null;
  }
  toastSuccess(`Joined "${grp.name}".`);
  await loadCloudData();
  notifyGroup('member_add', grp.id, `${meName()} joined ${grp.name}`, { title: grp.name });
  return grp;
}

// Create a group expense plus one split row per member. The PAYER's own share is
// recorded as 'done' immediately; everyone else's is 'pending' (the borrowed row).
// `shares` is [{userId, share}] from computeSplits and sums exactly to `amount`.
// `payerId` defaults to the current user; another member means "logged on their behalf"
// (created_by is filled in by the database default — the logged-in user).
export async function saveGroupExpense({ groupId, amount, description, category, pay, spentOn, spentAt, splitMode, shares, payerId = null }) {
  if (!cloudEnabled() || !state.user) return false;
  if (groupIsRetired(groupId)) {
    toastError('This group is retired — reactivate it to make changes.');
    return false;
  }
  const payer = payerId || state.user.id;
  const row = { group_id: groupId, payer_id: payer, amount, description, category, pay, spent_on: spentOn, spent_at: normalizeTime(spentAt), split_mode: splitMode };
  const insert = (r) => supabase.from('group_expenses').insert(r).select().single();
  let { data: exp, error } = await insert(row);
  // Database without migration_spent_at.sql: retry without the time so saving still works.
  if (isMissingSpentAt(error)) ({ data: exp, error } = await insert(stripSpentAt(row)));
  if (error) {
    // Before migration_paid_by_other.sql, only the payer may insert — say so plainly.
    if (payer !== state.user.id && /row-level security/i.test(error.message)) toastError('Adding for someone else needs a database update (migration_paid_by_other.sql).');
    else toastError('Could not save group expense: ' + error.message);
    return false;
  }
  const { error: sErr } = await supabase.from('expense_splits').insert(initialSplitRows(exp.id, shares, payer));
  if (sErr) {
    // Don't leave a share-less expense behind (it would count in nobody's balance).
    await supabase.from('group_expenses').delete().eq('id', exp.id);
    toastError('Could not save the split: ' + sErr.message);
    loadCloudData();
    return false;
  }
  // Notify the group's other members (best-effort push; never blocks the save).
  notifyExpense('expense_add', groupId, { amount, description, payerId: payer, expId: exp.id });
  // Refresh in the background so the form can close immediately; onGroupData
  // re-renders the list once the reload lands. Opposing debts net automatically
  // at read time (see netBetween in split.js) — no auto-settlement row needed.
  loadCloudData();
  // Return the new expense id so the caller can scroll/flash it in the list.
  return exp.id;
}

// Edit a group expense (its payer or whoever logged it). Updates the expense row and
// rebuilds its split rows from the new shares. Any share that changes resets to 'pending'
// (except the payer's own, which stays 'done'), so re-splitting re-collects. `payerId`
// re-assigns who paid (omit to keep the current payer).
export async function editGroupExpense({ expenseId, amount, description, category, pay, spentOn, spentAt, splitMode, shares, payerId = null }) {
  if (!cloudEnabled() || !state.user) return false;
  const existing = state.groupExpenses.find((e) => e.id === expenseId);
  if (existing && groupIsRetired(existing.group_id)) {
    toastError('This group is retired — reactivate it to make changes.');
    return false;
  }
  if (existing && !canManageExpense(existing, state.user.id)) {
    toastError('Only the person who paid or added this expense can edit it.');
    return false;
  }
  const payer = payerId || existing?.payer_id || state.user.id;
  // Only whoever logged it may hand it to a different payer (a payer who didn't log it
  // would lose the right to rebuild its splits mid-edit).
  if (existing && payer !== existing.payer_id && loggedBy(existing) !== state.user.id) {
    toastError('Only the person who added this expense can change who paid.');
    return false;
  }
  const patch = { amount, description, category, pay, spent_on: spentOn, spent_at: normalizeTime(spentAt), split_mode: splitMode, payer_id: payer };
  // RLS decides who may update; .select() tells us if a row was actually changed.
  const update = (p) => supabase.from('group_expenses').update(p).eq('id', expenseId).select('id');
  let { data: upd, error: uErr } = await update(patch);
  if (isMissingSpentAt(uErr)) ({ data: upd, error: uErr } = await update(stripSpentAt(patch)));
  if (!uErr && Array.isArray(upd) && upd.length === 0) uErr = { message: 'you can’t edit this expense' };
  if (uErr) {
    toastError('Could not update group expense: ' + uErr.message);
    return false;
  }
  // Rebuild splits: delete existing, insert fresh (payer's share auto-done).
  // Requires the splits_delete RLS policy (payer may delete their expense's splits).
  const { error: dErr } = await supabase.from('expense_splits').delete().eq('expense_id', expenseId);
  if (dErr) {
    toastError('Could not update splits: ' + dErr.message);
    return false;
  }
  const { error: sErr } = await supabase.from('expense_splits').insert(initialSplitRows(expenseId, shares, payer));
  if (sErr) {
    toastError('Expense updated but splits failed: ' + sErr.message);
    return false;
  }
  const gid = existing?.group_id;
  if (gid) notifyExpense('expense_edit', gid, { amount, description, payerId: payer, expId: expenseId });
  loadCloudData(); // background refresh; form closes immediately
  return true;
}

// Label-only edit of a group expense (payer or logger): updates category / payment / note
// (description), and optionally the date, WITHOUT touching amount or splits. Used when the
// group is retired or a share is already settled — rebuilding splits would reset those.
export async function updateGroupExpenseMeta({ expenseId, description, category, pay, spentOn, spentAt }) {
  if (!cloudEnabled() || !state.user) return false;
  const patch = { description, category, pay };
  if (spentOn !== undefined) patch.spent_on = spentOn;
  if (spentAt !== undefined) patch.spent_at = normalizeTime(spentAt);
  const update = (p) => supabase.from('group_expenses').update(p).eq('id', expenseId); // RLS: the payer or whoever logged it
  let { error } = await update(patch);
  if (isMissingSpentAt(error)) ({ error } = await update(stripSpentAt(patch)));
  if (error) {
    toastError('Could not save your changes: ' + error.message);
    return false;
  }
  await loadCloudData();
  return true;
}

// Delete a group expense (its payer or whoever logged it). Cascade removes its splits. Netting is
// computed live from pending shares, so removing the expense reverts the net
// automatically — no settlement rows to unwind. Manual settle-up rows are
// independent of any expense and are left intact.
export async function deleteGroupExpense(expenseId) {
  if (!cloudEnabled() || !state.user) return false;
  const existing = state.groupExpenses.find((e) => e.id === expenseId);
  if (existing && groupIsRetired(existing.group_id)) {
    toastError('This group is retired — reactivate it to make changes.');
    return false;
  }
  const { data: gone, error } = await supabase.from('group_expenses').delete().eq('id', expenseId).select('id');
  if (error || (Array.isArray(gone) && gone.length === 0)) {
    toastError('Could not delete: ' + (error?.message || 'only the person who paid or added it can delete it'));
    return false;
  }
  if (existing?.group_id) {
    const label = existing.description ? ` — ${existing.description}` : '';
    notifyGroup('expense_delete', existing.group_id, `${meName()} deleted ${fmt(existing.amount)} in ${grpName(existing.group_id)}${label}`);
  }
  await loadCloudData();
  return true;
}

// Set a group's cover (color scene) and optional icon. Any member may change these.
export async function setGroupIcon(groupId, { icon, color } = {}) {
  if (!cloudEnabled() || !state.user) return false;
  const patch = {};
  if (icon !== undefined) patch.icon = icon;
  if (color !== undefined) patch.color = color;
  const { error } = await supabase.from('groups').update(patch).eq('id', groupId);
  if (error) {
    toastError('Could not update group cover: ' + error.message);
    return false;
  }
  await loadCloudData();
  return true;
}

// Rename a group (any member — RLS groups_update allows members). Trims + caps
// length; no-ops on an empty name.
export async function renameGroup(groupId, name) {
  if (!cloudEnabled() || !state.user) return false;
  const clean = (name || '').trim().slice(0, 40);
  if (!clean) {
    toastError('Group name can’t be empty.');
    return false;
  }
  const { error } = await supabase.from('groups').update({ name: clean }).eq('id', groupId);
  if (error) {
    toastError('Could not rename group: ' + error.message);
    return false;
  }
  const wasDirect = isDirectGroup(groupId);
  await loadCloudData();
  if (!wasDirect) notifyGroup('group_rename', groupId, `${meName()} renamed the group to “${clean}”`, { title: clean });
  return true;
}

// Delete an entire group (creator/owner only). Cascades to members, expenses,
// and splits via ON DELETE CASCADE.
export async function deleteGroup(groupId) {
  if (!cloudEnabled() || !state.user) return false;
  // Capture members + name BEFORE deleting — group_members cascades away, so the
  // notify-group function can't re-read recipients for this event (see its header).
  const g = state.groups.find((x) => x.id === groupId);
  const wasDirect = !!g?.direct;
  const groupName = g?.name || 'a group';
  const recipientIds = (g?.members || []).map((m) => m.id).filter((id) => id !== state.user.id);
  const { error } = await supabase.from('groups').delete().eq('id', groupId).eq('created_by', state.user.id);
  if (error) {
    toastError('Could not delete group: ' + error.message);
    return false;
  }
  if (!wasDirect && recipientIds.length) {
    notifyGroup('group_delete', groupId, `${meName()} deleted the group “${groupName}”`, { title: groupName, recipientIds });
  }
  await loadCloudData();
  return true;
}

// Leave a group: remove only your own membership (RLS members_delete_self allows
// this). Other members and the group stay. The owner should delete/transfer instead.
export async function leaveGroup(groupId) {
  if (!cloudEnabled() || !state.user) return false;
  // Notify BEFORE removing self: once we're out of group_members the notify-group
  // membership check would reject us (403). Skip hidden direct-split containers.
  if (!isDirectGroup(groupId)) notifyGroup('member_leave', groupId, `${meName()} left ${grpName(groupId)}`);
  const { error } = await supabase.from('group_members').delete().eq('group_id', groupId).eq('user_id', state.user.id);
  if (error) {
    toastError('Could not leave group: ' + error.message);
    return false;
  }
  await loadCloudData();
  return true;
}

// Retire (archive) or reactivate a group — owner only. A retired group is
// read-only: no new expenses and no settling until it's reactivated. Sets
// retired_at to now() / null. Scoped to the creator to enforce owner-only.
export async function setGroupRetired(groupId, retired) {
  if (!cloudEnabled() || !state.user) return false;
  const retired_at = retired ? new Date().toISOString() : null;
  const { error } = await supabase.from('groups').update({ retired_at }).eq('id', groupId).eq('created_by', state.user.id);
  if (error) {
    toastError(`Could not ${retired ? 'retire' : 'reactivate'} group: ` + error.message);
    return false;
  }
  await loadCloudData();
  return true;
}

// True when the given group is retired (read-only). Used to block mutations.
const groupIsRetired = (groupId) => state.groups.some((g) => g.id === groupId && g.retired);
// True when the group has "Simplify debts" on (settling only via the You-owe card).
const groupIsSimplified = (groupId) => state.groups.some((g) => g.id === groupId && g.simplifyDebts);
const SIMPLIFIED_SETTLE_MSG = 'This group uses simplified debts — settle from the “You owe” card.';
// Settle actions currently running (double-tap guard). Keys: 'tr:<group>' / 'up:<group>:<member>'.
const settleInFlight = new Set();

// Group-wide "simplify debts" toggle: minimizes the number of repayments needed to
// settle the group, and everyone in the group sees the same simplified payments
// (view + settle routing; no split rewrite). Any member may toggle it (groups_update
// RLS allows members). Stored on the group so it's consistent for all.
export async function setGroupSimplify(groupId, on) {
  if (!cloudEnabled() || !state.user) return false;
  // Payments settled from the simplified view are only counted while Simplify is on
  // (see simplifyGuard.js) — refuse to turn it off once any exist. The DB trigger
  // guard_simplify_off enforces the same rule for older cached app builds.
  const group = state.groups.find((g) => g.id === groupId);
  if (!on && simplifyOffBlocked(group, state.settlements)) {
    toastError(SIMPLIFY_LOCKED_MSG);
    return false;
  }
  const { error } = await supabase.from('groups').update({ simplify_debts: !!on }).eq('id', groupId);
  if (error) {
    toastError(isSimplifyLockedError(error) ? SIMPLIFY_LOCKED_MSG : 'Could not update simplify setting: ' + error.message);
    return false;
  }
  await loadCloudData();
  return true;
}

// Public predicate for views (e.g. to route to a label-only edit when retired).
export const isGroupRetired = (groupId) => groupIsRetired(groupId);

// Update the current user's personal labels (category / payment / note) on their
// own split of a group expense. Does not affect other members or the shared row.
export async function updateMySplitMeta(splitId, { cat, pay, note }) {
  if (!cloudEnabled() || !state.user) return false;
  const { error } = await supabase.from('expense_splits').update({ cat, pay, note }).eq('id', splitId).eq('debtor_id', state.user.id);
  if (error) {
    toastError('Could not save your changes: ' + error.message);
    return false;
  }
  await loadCloudData();
  return true;
}

// Mark the current user's own split as settled ('done'), optionally recording the
// payment method they used to pay it back (their own, private to them).
export async function markShareDone(splitId, pay = null) {
  if (!cloudEnabled() || !state.user) return;
  // Block settling in a retired (read-only) group. Resolve the group via the
  // split's expense: split → group_expenses.group_id.
  const split = state.mySplits.find((s) => s.id === splitId);
  const exp = split && state.groupExpenses.find((e) => e.id === split.expense_id);
  if (exp && groupIsRetired(exp.group_id)) {
    toastError('This group is retired — reactivate it to make changes.');
    return;
  }
  // Simplified groups settle only from the "You owe" card: payments there are
  // re-routed transfers, so flipping one share would double-count a paid debt.
  if (exp && groupIsSimplified(exp.group_id)) {
    toastError(SIMPLIFIED_SETTLE_MSG);
    return;
  }
  const patch = { status: 'done', settled_at: new Date().toISOString() };
  if (pay) patch.pay = pay;
  const { error } = await supabase.from('expense_splits').update(patch).eq('id', splitId).eq('debtor_id', state.user.id);
  if (error) {
    toastError('Could not update: ' + error.message);
    return;
  }
  if (exp?.group_id) {
    // A settle concerns only the creditor (the expense payer), not the whole group.
    notifyGroup('settle', exp.group_id, `${meName()} settled ${fmt(split.share_amount)} in ${grpName(exp.group_id)}`, { recipientIds: [exp.payer_id] });
  }
  await loadCloudData();
}

// Settle up with another member across BOTH directions in one action: flip every
// pending share between the two of us (mine owed to them, and theirs owed to me on
// expenses I paid) to 'done', and record a manual settlement row for history.
// The net between us becomes 0. Idempotent (only touches 'pending' rows).
export async function settleUpWithMember(groupId, otherId, pay = null) {
  if (!cloudEnabled() || !state.user) return;
  if (groupIsRetired(groupId)) {
    toastError('This group is retired — reactivate it to make changes.');
    return;
  }
  if (groupIsSimplified(groupId)) {
    toastError(SIMPLIFIED_SETTLE_MSG);
    return;
  }
  // A double tap must not write a second history row (or race the first).
  const key = `up:${groupId}:${otherId}`;
  if (settleInFlight.has(key)) return;
  settleInFlight.add(key);
  try {
    await settleUpWithMemberNow(groupId, otherId, pay);
  } finally {
    settleInFlight.delete(key);
  }
}

async function settleUpWithMemberNow(groupId, otherId, pay) {
  const uid = state.user.id;
  const expInGroup = state.groupExpenses.filter((e) => e.group_id === groupId);
  const theyPaid = new Set(expInGroup.filter((e) => e.payer_id === otherId).map((e) => e.id));
  const iPaid = new Set(expInGroup.filter((e) => e.payer_id === uid).map((e) => e.id));

  // My pending shares owed to them (their expenses) + their pending shares owed
  // to me (my expenses). I'm allowed to update both: mine as debtor, theirs as payer.
  const myShares = state.mySplits.filter((s) => s.debtor_id === uid && s.status === 'pending' && theyPaid.has(s.expense_id));
  const theirShares = state.mySplits.filter((s) => s.debtor_id === otherId && s.status === 'pending' && iPaid.has(s.expense_id));

  const now = new Date().toISOString();
  // My own shares may carry my payment method; their shares must not (private).
  if (myShares.length) {
    const patch = { status: 'done', settled_at: now };
    if (pay) patch.pay = pay;
    const { error } = await supabase.from('expense_splits').update(patch).in('id', myShares.map((s) => s.id)).eq('debtor_id', uid);
    if (error) {
      toastError('Could not settle: ' + error.message);
      return;
    }
  }
  if (theirShares.length) {
    const { error } = await supabase.from('expense_splits').update({ status: 'done', settled_at: now }).in('id', theirShares.map((s) => s.id));
    if (error) {
      toastError('Could not settle: ' + error.message);
      return;
    }
  }

  // Record a manual settlement for history in whichever direction had a net debt.
  const net = netBetween(expInGroup, state.mySplits, uid, otherId); // >0 I owe them
  const absAmt = Math.abs(net);
  if (absAmt > 0) {
    const from_user = net > 0 ? uid : otherId;
    const to_user = net > 0 ? otherId : uid;
    await supabase.from('settlements').insert({ group_id: groupId, from_user, to_user, amount: absAmt, kind: 'manual', created_by: uid });
  }
  if (myShares.length || theirShares.length || absAmt > 0) {
    const other = state.groups.find((g) => g.id === groupId)?.members.find((m) => m.id === otherId);
    const withWho = other?.name ? ` with ${other.name}` : '';
    // Only the person settled with needs to know.
    notifyGroup('settle', groupId, `${meName()} settled up${withWho} in ${grpName(groupId)}`, { recipientIds: [otherId] });
  }
  await loadCloudData();
}

// Settle ONE payment from the simplified view: I paid `payeeId` `amount`. The
// simplified payee is often not the person on the underlying shares (re-routed), so
// no share is flipped — instead a 'transfer' settlement row is written and counted
// in the group nets (see groupNetsPaise), which moves both balances by exactly
// `amount`. Each transfer in the view is therefore settled on its own.
export async function settleSimplifiedTransfer(groupId, payeeId, amount) {
  if (!cloudEnabled() || !state.user) return;
  if (groupIsRetired(groupId)) {
    toastError('This group is retired — reactivate it to make changes.');
    return;
  }
  if (!(amount > 0) || !payeeId) return;
  // Only a simplified group counts transfers. If Simplify was switched off while the
  // settle popup was open, recording one would leave a payment no view counts.
  if (!groupIsSimplified(groupId)) {
    toastError('Simplify was turned off for this group — reopen it and settle again.');
    return;
  }
  // A double tap would record the same payment twice — and a transfer counts in the
  // balances, so that's real money. One in-flight settle per group at a time.
  const key = `tr:${groupId}`;
  if (settleInFlight.has(key)) return;
  settleInFlight.add(key);
  try {
    const uid = state.user.id;
    const row = { group_id: groupId, from_user: uid, to_user: payeeId, amount, kind: 'transfer', created_by: uid };
    const { error } = await supabase.from('settlements').insert(row);
    if (error) {
      toastError('Could not settle: ' + error.message);
      return;
    }
    notifyGroup('settle', groupId, `${meName()} paid you ${fmt(amount)} in ${grpName(groupId)}`, { recipientIds: [payeeId] });
    await loadCloudData();
    await maybeCloseBooks(groupId);
  } finally {
    settleInFlight.delete(key);
  }
}

// Close the books of a simplified group once EVERY balance is exactly 0: the server
// function close_group_books (migration_close_books.sql) re-checks the balances and,
// only then, marks all pending shares done and turns the transfers into history. After
// that the expenses read as settled and Simplify can be switched off again.
// Returns true if it closed. Safe to call any time — it does nothing otherwise.
const closeAttempted = new Map(); // groupId -> state signature already tried
export async function maybeCloseBooks(groupId) {
  if (!cloudEnabled() || !state.user) return false;
  const g = state.groups.find((x) => x.id === groupId);
  if (!g || g.retired) return false;
  const exps = state.groupExpenses.filter((e) => e.group_id === groupId);
  const expIds = new Set(exps.map((e) => e.id));
  const splits = state.mySplits.filter((s) => expIds.has(s.expense_id));
  const setts = state.settlements.filter((t) => t.group_id === groupId);
  if (!booksClosable(exps, splits, (g.members || []).map((m) => m.id), setts)) return false;
  // Don't retry the same state over and over if the server declined it.
  const sig = `${splits.filter((s) => s.status === 'pending').length}:${setts.filter((t) => t.kind === 'transfer').map((t) => t.id).sort().join(',')}`;
  if (closeAttempted.get(groupId) === sig) return false;
  closeAttempted.set(groupId, sig);
  const { data, error } = await supabase.rpc('close_group_books', { gid: groupId });
  if (error) {
    // Migration not run yet (function missing) — stay silent; balances are still right.
    console.warn('close_group_books:', error.message);
    return false;
  }
  if (!data?.closed) return false;
  await loadCloudData();
  return true;
}

// ---------------------------------------------------------------------------
// Realtime: reload cloud data when group expenses / splits change (e.g. another
// member marks their share done). Debounced so a burst of row changes = one reload.
// ---------------------------------------------------------------------------
let rtChannel = null;
let reloadTimer = null;

// A new chat message landed. Append it to that group's cached list (dedup by id,
// since our own insert also echoes back) and notify listeners so the view can
// append a bubble live or bump the unread badge. Granular — never a full reload.
function onMessageInsert(payload) {
  const msg = payload.new;
  if (!msg || !msg.group_id) return;
  const list = (state.groupMessages[msg.group_id] ||= []);
  const have = list.find((m) => m.id === msg.id);
  if (have) {
    // The echo of a message we sent: the server has it, so the tick can go solid right away.
    if (have._status && have._status !== 'sent') {
      have._status = 'sent';
      emitStatus(have);
    }
    return;
  }
  list.push(msg);
  messageListeners.forEach((fn) => fn(msg));
}

export function subscribeRealtime() {
  if (!cloudEnabled() || !state.user || rtChannel) return;
  const scheduleReload = () => {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => loadCloudData(), 300);
  };
  rtChannel = supabase
    .channel('group-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'group_expenses' }, scheduleReload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'expense_splits' }, scheduleReload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'settlements' }, scheduleReload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'groups' }, scheduleReload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members' }, scheduleReload)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_messages' }, onMessageInsert)
    .subscribe();
}

export function unsubscribeRealtime() {
  if (rtChannel) {
    supabase.removeChannel(rtChannel);
    rtChannel = null;
  }
}

// ---------------------------------------------------------------------------
// Manage sheet (create / join). Mirrors the category/payment manage sheets.
// ---------------------------------------------------------------------------

export function initGroupsFeature() {
  const createBtn = $('grpCreateBtn');
  if (!createBtn) return; // markup not present

  // "Create group" opens the full-screen New Group page (handled by the view).
  $('grpCreateBtn').onclick = () => {
    document.dispatchEvent(new CustomEvent('open-new-group'));
  };
}
