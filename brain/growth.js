// Moves the notes when the brain grows: new ones float in from outside the disc one after another, each coming to rest
// gently, while the others slide to their new places.
(Brain => {
  "use strict";

  const { TAU, ramp, hash, randomFrom } = Brain.base;
  const { R } = Brain.layout;

  const SLIDE_S = 3;
  const FLIGHT_S = 3.4;
  // A new note sets off this long after the one before. With many of them the gaps shrink, so that all have set off in time.
  const GAP_S = 1.1;
  const SETTING_OFF_S = 64;
  const CALM_S = 1.6;
  // From this share of its flight on a note hardly moves any more: its title appears, and it counts as added.
  const LANDED = 0.7;
  const GLOW = 0.6;
  const GLOW_S = 0.5;
  // After the flight the lines to other notes fade in.
  const LINKING_S = 1.4;
  // A project's card comes first, then what belongs to it.
  const ORDER = ["card", "decision", "document", "memory", "lesson", "session"];

  const gapOf = count => Math.min(GAP_S, SETTING_OFF_S / Math.max(1, count));
  // How long it takes until so many new notes are all in place, in seconds.
  const lasts = count => gapOf(count) * count + FLIGHT_S + LINKING_S;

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

  // Project by project, and the notes without one last. Notes of one type keep the order of the data.
  function inOrder(notes, clusters) {
    const place = ({ cluster, type }) => (cluster.id === null ? clusters.length : clusters.indexOf(cluster)) * ORDER.length + ORDER.indexOf(type);
    return notes.map(note => [place(note), note]).sort((a, b) => a[0] - b[0]).map(([, note]) => note);
  }

  // The model already has its new places. `standing` maps what was there before to where it was. view: { calm }; with
  // reduced motion the notes appear in place. onLand(note, gap) tells that a note has arrived.
  function create(model, standing, view, onLand = () => {}) {
    // While an item is on its way, item.move holds its move. `age` counts from its start and is negative before it.
    let moves = [];

    function add(item, from, options) {
      const move = { item, from, end: item.local, to: polar(item.local), age: 0, length: SLIDE_S, arriving: false, landed: false, still: false, free: false, ...options };
      item.move = move;
      moves.push(move);
      if (move.age >= 0 && !view.calm) item.local = between(from, move.to, 0);
    }

    const waiting = [];
    for (const item of [...model.clusters, ...model.notes]) {
      const was = standing.get(item);
      const { move } = item;
      if (!was) {
        if (item.cluster) Object.assign(item, { here: 0, linked: 0 });
        continue;
      }
      item.move = null;
      if (move?.arriving) {
        const left = move.length - move.age;
        // One in flight goes on from where it is, at the same speed.
        if (move.age < 0) waiting.push(item);
        else add(item, polar(was), { ...move, from: polar(was), end: item.local, to: polar(item.local), age: 0, length: left > 0 ? Math.max(0.9, left) : SLIDE_S, soft: left <= 0 });
      } else if (!view.calm && Math.hypot(was[0] - item.local[0], was[1] - item.local[1]) > 0.5) add(item, polar(was), {});
    }
    const queue = [...inOrder(waiting, model.clusters), ...inOrder(model.notes.filter(note => !standing.has(note)), model.clusters)];
    const gap = gapOf(queue.length);
    // A waiting note can't be seen and already has its place, for whoever asks where it will be.
    queue.forEach((note, i) => add(note, outside(note), { age: -gap * (i + 0.5), length: view.calm ? CALM_S : FLIGHT_S, arriving: true }));

    // True while the move isn't over.
    function advance(move, passed) {
      const { item, from, end, to, length, arriving } = move;
      move.age += passed;
      if (move.age < 0) return true;
      const t = Math.min(1, move.age / length);
      const still = view.calm || move.still;
      item.local = t === 1 || still ? end : between(from, to, arriving && !move.soft ? 1 - (1 - t) ** 3 : ramp(0, 1, t));
      if (arriving) {
        item.here = Math.max(item.here, ramp(0, still ? 1 : 0.45, t));
        if (!move.landed && t >= LANDED) {
          move.landed = true;
          if (!view.calm) Object.assign(item, { shine: GLOW, flareSize: 26 });
          onLand(item, gap);
        }
        const rested = move.age - length;
        if (rested >= GLOW_S) item.shine = 0;
        item.linked = Math.max(item.linked, ramp(0, LINKING_S, rested));
        if (rested < LINKING_S) return true;
      } else if (t < 1) return true;
      item.move = null;
      return false;
    }

    return {
      // How many of the new notes have yet to arrive.
      get left() {
        return moves.filter(move => move.arriving && !move.landed).length;
      },
      get sliding() {
        return moves.some(move => !move.arriving);
      },
      get finished() {
        return !moves.length;
      },
      // True if anything has moved. While the user has paused the motion, only notes they asked for go on.
      step(passed, paused = false) {
        let moved = false;
        moves = moves.filter(move => {
          if (paused && !move.free) return true;
          moved = true;
          return advance(move, passed);
        });
        return moved;
      },
      // Somebody wants to see these notes now: those that still wait appear in place.
      hurry(notes) {
        for (const { move } of notes) {
          if (!move?.arriving) continue;
          move.free = true;
          if (move.age < 0) Object.assign(move, { age: 0, still: true, length: CALM_S });
        }
      },
    };
  }

  Brain.growth = { create, lasts };
})(globalThis.Brain ??= {});
