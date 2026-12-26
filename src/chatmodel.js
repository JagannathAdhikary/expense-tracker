// Pure helpers for laying out the group chat (DOM-free, unit-tested): which message starts / ends
// a run from one sender, where a new day begins, and a stable colour for a sender's name.

// Local calendar day of an ISO timestamp as YYYY-MM-DD (what the viewer thinks of as "that day").
export function localDay(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Flags for appending `msg` after `prev` (or null when it's the first message).
//   newDay — a day chip goes before it;   start — it opens a run (name/avatar-gap, rounded top).
export function nextFlags(prev, msg) {
  const newDay = !prev || localDay(prev.created_at) !== localDay(msg.created_at);
  return { newDay, start: newDay || prev.sender_id !== msg.sender_id };
}

// Layout for a whole thread: [{ msg, newDay, start, end }]. `breakAt` forces a run break before that
// index (the "New messages" divider), so the rows either side of it round off on their own.
export function layoutMessages(msgs, { breakAt = -1 } = {}) {
  const out = msgs.map((msg, i) => {
    const f = nextFlags(msgs[i - 1] || null, msg);
    return { msg, newDay: f.newDay, start: f.start || i === breakAt, end: false };
  });
  out.forEach((o, i) => {
    o.end = !out[i + 1] || out[i + 1].start;
  });
  return out;
}

// Deterministic hue (0–359) from a user id, so each sender keeps one name colour.
export function hueOf(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
}
