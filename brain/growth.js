// Moves the notes when the brain grows: new ones float in from outside the disc, the others slide to their new places.
(Brain => {
  "use strict";

  const { TAU, clamp, ramp, hash, randomFrom } = Brain.base;
  const { R } = Brain.layout;

  const SLIDE_S = 1.8;
  const FLIGHT_S = 2.2;
  // The new notes set off one after another over this time.
  const SPREAD_S = 1.6;
  const CALM_S = 0.8;

  // Moving round the core instead of straight ahead keeps every note on the disc.
  const polar = ([x, z, y]) => ({ r: Math.hypot(x, z), angle: Math.atan2(z, x), y });

  function between(from, to, share) {
    const turn = to.angle - from.angle;
    const angle = from.angle + (turn - Math.round(turn / TAU) * TAU) * share;
    const r = from.r + (to.r - from.r) * share;
    return [Math.cos(angle) * r, Math.sin(angle) * r, from.y + (to.y - from.y) * share];
  }

  // The new notes come in along the arms, which wind outwards the same way.
  function outside(note) {
    const random = randomFrom(hash(String(note.id)));
    return { r: R * (1.7 + random() * 0.5), angle: polar(note.local).angle + 0.9, y: (random() - 0.5) * 500 };
  }

  // The model already has its new places. `standing` maps what was there before to where it was.
  function create(model, standing, calm) {
    const moves = [];
    let time = 0;
    let total = 0;

    function add(item, from, { wait = 0, length = SLIDE_S, arriving = false }) {
      moves.push({ item, from, end: item.local, to: polar(item.local), wait, length, arriving });
      total = Math.max(total, wait + length);
      if (arriving) item.arriving = true;
      if (!calm) item.local = between(from, polar(item.local), 0);
    }

    const length = calm ? CALM_S : FLIGHT_S;
    const added = model.clusters.flatMap(cluster => cluster.notes).filter(note => !standing.has(note));
    added.forEach((note, i) => {
      note.here = 0;
      add(note, calm ? polar(note.local) : outside(note), { wait: calm ? 0 : SPREAD_S * i / added.length, length, arriving: true });
    });
    for (const [item, was] of standing) {
      // A note that was still on its way goes on from where it is.
      if (item.arriving) add(item, polar(was), { length, arriving: true });
      else if (!calm && Math.hypot(was[0] - item.local[0], was[1] - item.local[1]) > 0.5) add(item, polar(was), {});
    }

    function move({ item, from, end, to, wait, length, arriving }) {
      const t = clamp((time - wait) / length, 0, 1);
      if (arriving) item.here = Math.max(item.here, ramp(0, calm ? 1 : 0.35, t));
      if (t < 1) {
        if (!calm) item.local = between(from, to, arriving ? 1 - (1 - t) ** 3 : ramp(0, 1, t));
        return true;
      }
      item.local = end;
      if (arriving) {
        item.arriving = false;
        // A small flash on arrival; it fades by itself.
        if (!calm) Object.assign(item, { flare: 0.8, flareSize: 22 });
      }
      return false;
    }

    return {
      // How far the whole movement has come, from 0 to 1.
      get share() {
        return total ? Math.min(1, time / total) : 1;
      },
      // True while something is still on its way.
      step(passed) {
        time += passed;
        let left = 0;
        for (const one of moves) if (move(one)) moves[left++] = one;
        moves.length = left;
        return left > 0;
      },
    };
  }

  Brain.growth = { create };
})(globalThis.Brain ??= {});
