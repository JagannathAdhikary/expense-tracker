// "Spent at" — the time of day an expense happened, as "HH:MM" (24h, local, no seconds).
// Pure + DOM-free.
//
// Stored next to the spend DATE (spent_on): personal records carry `time`, group expenses
// `spent_at`. Entries made before this existed have none, so for those the time the row was
// last saved / created stands in as the spent time (effectiveTime).

const pad = (n) => String(n).padStart(2, '0');

// The current local time as "HH:MM".
export function hhmm(d = new Date()) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Local "HH:MM" of a millisecond timestamp (null when invalid).
export function fromMs(ms) {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : hhmm(d);
}

// Accepts "9:05", "09:05", "09:05:30" (Postgres `time`), returns "HH:MM" or null.
export function normalizeTime(t) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(String(t ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return `${pad(h)}:${m[2]}`;
}

// The spent time to use: the stored one, else the legacy stand-in (when the row was last saved).
export function effectiveTime(time, fallbackMs) {
  return normalizeTime(time) || (fallbackMs != null ? fromMs(fallbackMs) : null);
}

// "1:30 pm"
export function format12(t) {
  const n = normalizeTime(t);
  if (!n) return '';
  const [h, m] = n.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'am' : 'pm'}`;
}

// Sortable local epoch ms of the spend moment: its date at its (effective) time of day.
export function spentTs(date, time, fallbackMs) {
  const base = new Date(`${date}T00:00:00`);
  if (Number.isNaN(base.getTime())) return fallbackMs ?? 0;
  const t = effectiveTime(time, fallbackMs);
  if (t) {
    const [h, m] = t.split(':').map(Number);
    base.setHours(h, m, 0, 0);
  }
  return base.getTime();
}

// Databases that haven't had migration_spent_at.sql run reject the column; callers retry without it.
export const isMissingSpentAt = (err) => !!err && /spent_at/i.test(`${err.message || ''} ${err.details || ''} ${err.hint || ''}`);
export function stripSpentAt(rows) {
  const one = (r) => {
    const { spent_at, ...rest } = r; // eslint-disable-line no-unused-vars
    return rest;
  };
  return Array.isArray(rows) ? rows.map(one) : one(rows);
}
