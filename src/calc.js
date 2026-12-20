// Tiny arithmetic evaluator for the add-expense amount field. Pure + DOM-free.
//
// Supports  + − - × * ÷ / ( )  and a calculator-style  %:
//   200 + 10%  → 220     (percent OF the left operand when added/subtracted)
//   200 − 10%  → 180
//   200 × 10%  → 20      (percent as a plain fraction when multiplied/divided)
//   10%        → null    (a lone percentage has no base — treated as invalid)
// Hand-rolled recursive descent: never uses eval()/Function.

// Map the keyboard-friendly / typographic variants onto one canonical alphabet and drop
// anything else (letters, currency symbols, thousands commas, spaces).
export function normalize(str) {
  return String(str ?? '')
    .replace(/[−–]/g, '-')
    .replace(/[×xX*]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[^0-9.+\-*/%()]/g, '');
}

// True when the text contains anything beyond a plain number (so it needs evaluating).
export function isExpression(str) {
  const s = normalize(str);
  // A single leading minus on a number is still a plain number-ish; treat any operator
  // after the first char, or any parens/percent, as an expression.
  return /[+\-*/%()]/.test(s.replace(/^[+-]/, ''));
}

// Drop dangling operators so a half-typed "12+" can still preview as 12.
export function trimTrailing(str) {
  return normalize(str).replace(/[+\-*/.(]+$/, '');
}

// Strict variant of normalize: ignores only spaces, commas and ₹; any other stray
// character (letters, ;, etc.) makes the whole input invalid instead of being dropped.
function clean(str) {
  const raw = String(str ?? '').replace(/[\s,₹]/g, '');
  if (/[^0-9.+\-−–×xX*÷/%()]/.test(raw)) return null;
  return normalize(raw);
}

function tokenize(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/[0-9.]/.test(c)) {
      let j = i;
      let dots = 0;
      while (j < s.length && /[0-9.]/.test(s[j])) {
        if (s[j] === '.') dots++;
        j++;
      }
      const raw = s.slice(i, j);
      if (dots > 1 || raw === '.') return null;
      out.push({ t: 'num', v: parseFloat(raw) });
      i = j;
    } else {
      out.push({ t: c });
      i++;
    }
  }
  return out;
}

class Bad extends Error {}

// Evaluate; returns a number rounded to paise, or null when invalid / incomplete /
// divide-by-zero / non-finite.
export function evaluate(str) {
  const s = clean(str);
  if (!s) return null;
  const toks = tokenize(s);
  if (!toks) return null;
  let p = 0;
  const peek = () => toks[p]?.t;

  // value of an operand where a % flag means "treat as fraction" (used outside +/-)
  const plain = (x) => (x.pct ? x.v / 100 : x.v);

  function primary() {
    const tk = toks[p];
    if (!tk) throw new Bad();
    let node;
    if (tk.t === 'num') {
      p++;
      node = { v: tk.v, pct: false };
    } else if (tk.t === '(') {
      p++;
      const inner = expr();
      if (peek() !== ')') throw new Bad();
      p++;
      node = { v: inner, pct: false };
    } else throw new Bad();
    if (peek() === '%') {
      p++;
      node = { v: node.v, pct: true };
    }
    return node;
  }

  function unary() {
    if (peek() === '-') {
      p++;
      const n = unary();
      return { v: -n.v, pct: n.pct };
    }
    if (peek() === '+') {
      p++;
      return unary();
    }
    return primary();
  }

  function term() {
    let left = unary();
    while (peek() === '*' || peek() === '/') {
      const op = toks[p++].t;
      const right = unary();
      const a = plain(left);
      const b = plain(right);
      if (op === '/' && b === 0) throw new Bad();
      left = { v: op === '*' ? a * b : a / b, pct: false };
    }
    return left;
  }

  function expr() {
    let left = term();
    if (peek() !== '+' && peek() !== '-') {
      if (left.pct && p === toks.length) throw new Bad(); // lone "10%"
    }
    let acc = plain(left);
    while (peek() === '+' || peek() === '-') {
      const op = toks[p++].t;
      const right = term();
      const b = right.pct ? (acc * right.v) / 100 : right.v;
      acc = op === '+' ? acc + b : acc - b;
    }
    return acc;
  }

  try {
    const v = expr();
    if (p !== toks.length || !Number.isFinite(v)) return null;
    return Math.round((v + Number.EPSILON) * 100) / 100;
  } catch (e) {
    if (e instanceof Bad) return null;
    throw e;
  }
}

// What the amount field resolves to: the number, or NaN when the text isn't a valid
// positive-or-not amount. Plain numbers skip the evaluator entirely so existing input
// behaves exactly as before.
export function amountOf(str) {
  const s = clean(str);
  if (!s) return NaN;
  if (/^\d*\.?\d*$/.test(s)) return s === '.' ? NaN : parseFloat(s);
  const v = evaluate(s);
  return v == null ? NaN : v;
}
