// Network-activity tracker behind the thin progress bar at the top of the screen.
//
// Every Supabase request is wrapped (see supabase.js), so anything that waits on the
// cloud — saving, settling, deleting, loading a group, uploading a photo — shows the bar
// without each call site having to opt in. Two timings keep it calm:
//   - `delay`:   only appear if the work is still running after this long, so fast
//                requests never flash the bar;
//   - `minShow`: once shown, stay at least this long, so it never blinks on/off.
// DOM-free (timers are injectable) so the state machine is unit-tested.

export function createActivityTracker({ delay = 160, minShow = 420, timers = globalThis, now = () => Date.now() } = {}) {
  let inflight = 0;
  let visible = false;
  let shownAt = 0;
  let showTimer = null;
  let hideTimer = null;
  const listeners = new Set();

  const emit = () => listeners.forEach((fn) => fn(visible));
  const setVisible = (v) => {
    if (visible === v) return;
    visible = v;
    if (v) shownAt = now();
    emit();
  };

  function start() {
    inflight++;
    if (hideTimer) {
      // New work arrived while we were about to hide — just stay up.
      timers.clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (!visible && !showTimer) {
      showTimer = timers.setTimeout(() => {
        showTimer = null;
        if (inflight > 0) setVisible(true);
      }, delay);
    }
    let ended = false;
    return function end() {
      if (ended) return; // each start() is ended at most once
      ended = true;
      inflight = Math.max(0, inflight - 1);
      if (inflight > 0) return;
      if (showTimer) {
        // Finished before the bar ever appeared — nothing to show.
        timers.clearTimeout(showTimer);
        showTimer = null;
        return;
      }
      if (visible && !hideTimer) {
        const wait = Math.max(0, minShow - (now() - shownAt));
        hideTimer = timers.setTimeout(() => {
          hideTimer = null;
          if (inflight === 0) setVisible(false);
        }, wait);
      }
    };
  }

  /** Track a promise: the bar covers it until it settles. Returns the same result. */
  function track(promise) {
    const end = start();
    return Promise.resolve(promise).finally(end);
  }

  return {
    start,
    track,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    get visible() {
      return visible;
    },
    get inflight() {
      return inflight;
    },
  };
}

// The app-wide tracker (supabase.js feeds it, motion.js paints it).
export const activity = createActivityTracker();
