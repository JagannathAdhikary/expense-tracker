// Experimental: arithmetic in the add-expense amount field.
//
// The amount box is a plain text input with a decimal keypad (so phones show digits), and
// this module adds what that keypad lacks: a small operator bar pinned above the keyboard
// (+ − × ÷ %), a live "= ₹result" preview, and evaluate-on-blur/Enter. Plain numbers
// behave exactly as before. To remove the feature: delete this file, `calc.js`, the
// #amtPreview/#calcBar markup, and restore `readAmount()` to parseFloat($('iamt').value).

import { $ } from '../dom.js';
import { amountOf, evaluate, isExpression, trimTrailing } from '../calc.js';
import { fmt } from '../format.js';

const INPUT_RE = /[^0-9.+\-−×÷*/%()xX ]/g;
const OPS = '+−×÷';

// Other modules can react to the amount changing (typed, calculated or set from code).
const listeners = [];
export const onAmountChange = (fn) => listeners.push(fn);

// The numeric value of the amount field (NaN when empty / not a valid amount yet).
export function readAmount() {
  return amountOf($('iamt').value);
}

function fire() {
  $('iamt').dispatchEvent(new Event('input', { bubbles: true }));
}

function setValue(v, caret) {
  const el = $('iamt');
  el.value = v;
  const c = caret ?? v.length;
  try {
    el.setSelectionRange(c, c);
  } catch {
    /* some input types don't support selection */
  }
  fire();
}

// The expression that produced the current (resolved) number, so it can be brought back for editing
// within this same session. Dropped as soon as the amount is changed or the form is reset.
let lastExpr = null; // { expr, result }
function showExpr() {
  const b = $('amtExpr');
  if (!b) return;
  $('amtExprText').textContent = lastExpr ? lastExpr.expr : '';
  b.classList.toggle('show', !!lastExpr);
}

function updatePreview() {
  const el = $('amtPreview');
  if (!el) return;
  const raw = $('iamt').value;
  if (!isExpression(raw)) {
    el.textContent = '';
    el.classList.remove('show');
    return;
  }
  const v = evaluate(trimTrailing(raw));
  if (v == null) {
    el.textContent = '';
    el.classList.remove('show');
    return;
  }
  el.textContent = '= ' + fmt(v);
  el.classList.add('show');
}

// Turn "100+50" into "150" in place. Returns false when the text isn't a valid expression.
function applyResult() {
  const raw = $('iamt').value;
  if (!isExpression(raw)) return true;
  const v = evaluate(raw);
  if (v == null) return false;
  setValue(String(v));
  lastExpr = { expr: raw.trim(), result: String(v) }; // (after setValue, which clears any older one)
  showExpr();
  return true;
}

function insertOp(op) {
  const el = $('iamt');
  const val = el.value;
  const s = el.selectionStart ?? val.length;
  const e = el.selectionEnd ?? val.length;
  const before = val.slice(0, s);
  const after = val.slice(e);
  const prev = before.slice(-1);
  if (op === '%') {
    if (!/[0-9)]/.test(prev)) return; // percent only makes sense after a number
    return setValue(before + '%' + after, s + 1);
  }
  if (!before.trim()) {
    if (op === '−') return setValue('−' + after, 1); // allow a leading minus only
    return;
  }
  // Replace a trailing operator instead of stacking two (12+ then × → 12×).
  if (OPS.includes(prev) || prev === '-') {
    if (before.length === 1 && op !== '−') return; // lone leading minus stays
    return setValue(before.slice(0, -1) + op + after, s);
  }
  setValue(before + op + after, s + 1);
}

// ---- Operator bar above the keyboard -------------------------------------------------
function syncBar() {
  const bar = $('calcBar');
  if (!bar.classList.contains('show')) return;
  const vv = window.visualViewport;
  const kb = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
  bar.style.bottom = Math.round(kb) + 'px';
}

function showBar(on) {
  const bar = $('calcBar');
  const want = on && $('add').classList.contains('active') && !$('iamt').disabled;
  bar.classList.toggle('show', want);
  if (want) syncBar();
}

export function initAmountCalc() {
  const el = $('iamt');
  const bar = $('calcBar');

  // The amount is centered and sized to its content via a hidden mirror (#amtSizer[data-v]).
  // Keep it in step with the value even when other code assigns `el.value = …` directly.
  const sizer = $('amtSizer');
  const syncSize = () => {
    sizer.dataset.v = el.value || '0';
    $('amtField').classList.toggle('has-val', !!el.value);
    // Shrink long expressions so they stay on screen.
    const n = el.value.length;
    $('amtField').style.setProperty('--amt-scale', n <= 9 ? '1' : n <= 13 ? '.78' : n <= 17 ? '.6' : '.45');
    if (lastExpr && el.value !== lastExpr.result) {
      lastExpr = null;
      showExpr();
    }
    listeners.forEach((fn) => fn());
  };
  const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  Object.defineProperty(el, 'value', {
    get() {
      return d.get.call(el);
    },
    set(v) {
      d.set.call(el, v);
      syncSize();
    },
  });
  el.addEventListener('input', syncSize);
  syncSize();

  el.addEventListener('input', () => {
    // Strip anything the calculator can't use (letters, ₹, commas pasted in, …).
    const clean = el.value.replace(INPUT_RE, '');
    if (clean !== el.value) {
      const caret = (el.selectionStart ?? clean.length) - (el.value.length - clean.length);
      el.value = clean;
      try {
        el.setSelectionRange(Math.max(0, caret), Math.max(0, caret));
      } catch {
        /* ignore */
      }
    }
    updatePreview();
  });

  el.addEventListener('focus', () => {
    updatePreview(); // form may have been reset programmatically since last time
    showBar(true);
  });
  el.addEventListener('blur', () => {
    showBar(false);
    applyResult();
    updatePreview();
  });
  el.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      applyResult();
    }
  });

  // Bring the expression back (e.g. "100+50") to edit it.
  $('amtExpr').addEventListener('click', () => {
    if (!lastExpr) return;
    const expr = lastExpr.expr;
    lastExpr = null;
    showExpr();
    setValue(expr);
    el.focus();
  });

  // Buttons must not steal focus from the field (that would close the keyboard).
  const keep = (ev) => ev.preventDefault();
  // (mousedown only — preventDefault on touchstart would also cancel the tap's click.)
  bar.addEventListener('mousedown', keep);
  bar.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-k]');
    if (!b) return;
    insertOp(b.dataset.k);
  });

  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener('resize', syncBar);
    vv.addEventListener('scroll', syncBar);
  }
}
