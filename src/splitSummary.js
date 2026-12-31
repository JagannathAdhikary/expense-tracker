// One-line summary of the add-expense "Split with" choice. Pure + DOM-free.
//   nothing chosen            → "Split with friends · optional"
//   a group                   → "Goa Trip · 4 people · Equally"
//   friends                   → "Priya & Bob · 3 people · By amount"
//   some left out (equal)     → "Goa Trip · 3 of 4 people · Equally"
//   someone else paid         → "Goa Trip · 4 people · Equally · Bikram paid"

const MODE = { equal: 'Equally', amount: 'By amount', percent: 'By %', shares: 'By shares' };

export function friendLabel(names) {
  const n = names.map((x) => String(x || 'Friend').split(' ')[0]);
  if (n.length <= 1) return n[0] || '';
  if (n.length === 2) return `${n[0]} & ${n[1]}`;
  return `${n[0]}, ${n[1]} +${n.length - 2}`;
}

// groupName: chosen group's name (or null); friendNames: chosen friends' names;
// count: people who take a share; total: everyone in the split (incl. you);
// payerName: set only when someone other than you paid.
// Returns { title, meta } — the form shows them as a bold name + a soft pill.
export function splitParts({ groupName = null, friendNames = [], count = 0, total = 0, mode = 'equal', payerName = null }) {
  const who = groupName ?? (friendNames.length ? friendLabel(friendNames) : '');
  if (!who) return { title: 'Split with friends', meta: 'optional' };
  const people = count < total ? `${count} of ${total} people` : `${total} ${total === 1 ? 'person' : 'people'}`;
  const paid = payerName ? ` · ${payerName} paid` : '';
  return { title: who, meta: `${people} · ${MODE[mode] || MODE.equal}${paid}` };
}

// The same thing as one plain string (for aria-label / tests).
export function summarizeSplit(opts) {
  const { title, meta } = splitParts(opts);
  return `${title} · ${meta}`;
}
