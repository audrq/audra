// Small helpers for the other scripts. Every script of the page adds one part to the single global, Brain.
(Brain => {
  "use strict";

  const TAU = Math.PI * 2;
  const WHITE = [255, 255, 255];
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const mix = (color, other, amount) => color.map((value, i) => value + (other[i] - value) * amount);
  const rgba = (color, alpha) => "rgba(" + color.map(Math.round).join(",") + "," + alpha + ")";

  // Rises smoothly from 0 at `low` to 1 at `high`.
  function ramp(low, high, value) {
    const t = clamp((value - low) / (high - low), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function hash(text) {
    let value = 2166136261;
    for (let i = 0; i < text.length; i += 1) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    return value >>> 0;
  }

  // Seeded, so the same notes always give the same galaxy.
  function randomFrom(seed) {
    let state = seed | 0;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const spread = random => random() + random() + random() - 1.5;

  // Shortens a text without cutting a character in half.
  function cut(text, most) {
    const letters = [...text];
    return letters.length > most ? letters.slice(0, most - 1).join("").trimEnd() + "…" : text;
  }

  const byId = id => document.getElementById(id);
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  Brain.base = { TAU, WHITE, clamp, mix, rgba, ramp, hash, randomFrom, spread, cut, byId, el };
})(globalThis.Brain ??= {});
