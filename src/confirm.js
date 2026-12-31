// Styled confirm dialog — a promise-based replacement for window.confirm().

import { $ } from './dom.js';
import { icon } from './icons.js';

/**
 * Show a modern confirm modal.
 * @param {string} message   body text
 * @param {object} [opts]     { title, confirmLabel, cancelLabel, danger, hold, alert }
 *   alert: info-only — hides the cancel button (a single OK).
 * @returns {Promise<boolean>} resolves true if confirmed
 */
export function confirmModal(message, { title = 'Confirm', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, hold = false, alert = false } = {}) {
  return new Promise((resolve) => {
    const modal = $('confirmModal');
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = message;
    const yes = $('confirmYes');
    const no = $('confirmNo');
    // hold: the confirm button must be pressed and held (a bar fills across it) — for deletes.
    modal.classList.toggle('hold-confirm', hold);
    if (hold) yes.innerHTML = `<span class="hold-fill"></span><span class="hold-lbl">${icon.hand({ size: 19 })}${confirmLabel}</span>`;
    else yes.textContent = confirmLabel;
    no.textContent = cancelLabel;
    no.hidden = alert;
    yes.classList.toggle('danger-btn', danger);
    let raf = 0;
    const stopHold = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      yes.classList.remove('holding');
      yes.style.setProperty('--hold', '0');
    };
    const done = (val) => {
      stopHold();
      modal.classList.remove('open');
      no.hidden = false;
      yes.onclick = null;
      yes.onpointerdown = yes.onpointerup = yes.onpointercancel = yes.onpointerleave = yes.onkeydown = yes.onkeyup = yes.oncontextmenu = null;
      no.onclick = null;
      modal.onclick = null;
      resolve(val);
    };
    if (hold) {
      const HOLD_MS = 900;
      const start = () => {
        if (raf) return;
        const t0 = performance.now();
        yes.classList.add('holding');
        const tick = (now) => {
          const p = Math.min(1, (now - t0) / HOLD_MS);
          yes.style.setProperty('--hold', String(p));
          if (p >= 1) {
            raf = 0;
            navigator.vibrate?.(20);
            done(true);
          } else raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      };
      yes.onclick = null; // a plain tap does nothing
      yes.onpointerdown = (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        try { yes.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        start();
      };
      yes.onpointerup = yes.onpointercancel = stopHold;
      yes.oncontextmenu = (e) => e.preventDefault();
      yes.onkeydown = (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          start();
        }
      };
      yes.onkeyup = stopHold;
    } else {
      yes.onclick = () => done(true);
    }
    no.onclick = () => done(false);
    modal.onclick = (e) => {
      if (e.target === modal) done(false);
    };
    modal.classList.add('open');
  });
}

// The one settle popup: [slide to mark as settled] · [Pay now using UPI] · Close.
//   amount/name/upi/avatar describe who is being paid; `link` is the prefilled upi:// link (no link →
//   no pay button, e.g. the payee has no UPI id); `hint` is a one-line note (e.g. what it clears).
// Sliding all the way plays a "Settled" animation, then the popup closes. Tapping Pay opens the UPI app and
// the sheet stays open — on coming back it prompts you to slide (the app can't see the payment result itself).
// Resolves { confirmed, pay }: pay is 'UPI' when the UPI button was used, else null (the method can be
// added later by editing the row).
export function settleSheet({ amount, name = '', avatar = '', upi = '', link = null, hint = '' }) {
  return new Promise((resolve) => {
    const modal = $('settleSheet');
    const payBtn = $('ssPay');
    const cancel = $('ssCancel');
    const track = $('ssSlide');
    const knob = $('ssKnob');
    $('ssAvatar').innerHTML = avatar;
    $('ssName').textContent = name;
    $('ssUpi').textContent = upi;
    $('ssAmt').textContent = amount;
    $('ssHint').textContent = hint;
    knob.innerHTML = icon.chevronRight({ size: 22 });
    payBtn.innerHTML = `${icon.wallet({ size: 19 })}<span>Pay now using UPI</span>`;
    payBtn.style.display = link ? '' : 'none';
    modal.classList.toggle('has-upi', !!link);
    modal.classList.remove('back');
    track.classList.remove('done', 'snap');
    track.style.setProperty('--x', '0px');
    track.setAttribute('aria-valuenow', '0');

    let launched = false;
    let finished = false;
    let x = 0;
    let max = 0;
    let drag = null;
    const measure = () => {
      max = Math.max(0, track.clientWidth - knob.offsetWidth - 8);
    };
    const setX = (v) => {
      x = Math.max(0, Math.min(max, v));
      track.style.setProperty('--x', `${x}px`);
      track.style.setProperty('--p', max ? (x / max).toFixed(3) : '0');
      track.setAttribute('aria-valuenow', String(Math.round(max ? (x / max) * 100 : 0)));
    };
    const done = (confirmed) => {
      document.removeEventListener('visibilitychange', onVisible);
      modal.classList.remove('open');
      payBtn.onclick = cancel.onclick = modal.onclick = null;
      track.onpointerdown = track.onpointermove = track.onpointerup = track.onpointercancel = track.onkeydown = null;
      resolve({ confirmed, pay: confirmed && launched ? 'UPI' : null });
    };
    const complete = () => {
      if (finished) return;
      finished = true;
      measure();
      track.classList.add('snap');
      setX(max);
      track.classList.add('done'); // fill → solid green, "Settled ✓" pops in
      navigator.vibrate?.(18);
      setTimeout(() => done(true), 1100);
    };
    const onVisible = () => {
      if (!launched || document.hidden || finished) return;
      modal.classList.add('back');
      $('ssHint').textContent = 'Back from your UPI app? Slide to mark it settled once the payment went through.';
    };
    document.addEventListener('visibilitychange', onVisible);

    track.onpointerdown = (e) => {
      if (finished || !e.target.closest('#ssKnob')) return;
      measure();
      track.classList.remove('snap');
      drag = { x0: e.clientX, from: x, id: e.pointerId };
      try { track.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    track.onpointermove = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      setX(drag.from + e.clientX - drag.x0);
    };
    track.onpointerup = track.onpointercancel = () => {
      if (!drag) return;
      drag = null;
      if (max && x >= max * 0.9) return complete();
      track.classList.add('snap'); // spring back
      setX(0);
    };
    // Keyboard / assistive tech: Enter, Space or → completes it (no dragging needed).
    track.onkeydown = (e) => {
      if (['Enter', ' ', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        complete();
      }
    };

    payBtn.onclick = () => {
      launched = true;
      window.location.href = link; // opens the UPI app chooser (Android); a harmless no-op elsewhere
    };
    cancel.onclick = () => !finished && done(false);
    modal.onclick = (e) => {
      if (e.target === modal && !finished) done(false);
    };
    modal.classList.add('open');
    requestAnimationFrame(measure);
  });
}
