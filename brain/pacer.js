// Chooses the drawing quality from the time between frames. Level 0 is the best.
(Brain => {
  "use strict";

  const WINDOW = 24;
  const SLOW_MS = 20;
  // A longer gap is a break in the movement, not a slow frame.
  const BREAK_MS = 500;
  // This many good windows in a row are needed before a better level is tried again.
  const PATIENCE = 12;

  function create(levels) {
    const last = levels - 1;
    // How often each level turned out too slow; after the second time it isn't tried again.
    const failures = Array(levels).fill(0);
    let level = 0;
    let times = [];
    let good = 0;
    let before = null;
    let settled = false;

    function judge(typical) {
      if (typical <= SLOW_MS) {
        good += 1;
        before = null;
        if (level && good >= PATIENCE && failures[level - 1] < 2) {
          level -= 1;
          good = 0;
        }
        return;
      }
      good = 0;
      before ??= { level, typical };
      if (level < last) {
        failures[level] += 1;
        level += 1;
      } else if (typical > before.typical * 0.9) {
        // Less detail didn't help, so the display itself is slow, as in a battery saving mode.
        level = before.level;
        settled = true;
      }
    }

    return {
      get level() {
        return level;
      },
      // Takes the time since the previous frame of the same movement. True when the level has changed.
      add(ms) {
        if (settled || ms > BREAK_MS) return false;
        times.push(ms);
        if (times.length < WINDOW) return false;
        const old = level;
        // The median, so that a single hiccup counts for nothing.
        judge(times.sort((a, b) => a - b)[WINDOW >> 1]);
        times = [];
        return level !== old;
      },
    };
  }

  Brain.pacer = { create };
})(globalThis.Brain ??= {});
