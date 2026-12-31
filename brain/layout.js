// Where every note stands in the galaxy. The disc lies in the plane y = 0 and its core is the origin.
(Brain => {
  "use strict";

  const { TAU, clamp, hash, randomFrom, spread } = Brain.base;

  // R is the radius of the visible disc in world units; INNER and OUTER are fractions of it.
  const R = 1000;
  const INNER = 0.27;
  const OUTER = 0.95;
  const WIND = 3.05;

  const swirl = r => WIND * Math.log(r / 0.16);
  const armAngle = (arm, r) => arm.angle + swirl(r);

  // Projects follow one another along the arms; those with recent work sit further out.
  function place(clusters) {
    const projects = clusters.filter(cluster => cluster.id !== null);
    const count = projects.length > 20 ? 4 : projects.length > 8 ? 3 : 2;
    const middleDate = cluster => cluster.notes[cluster.notes.length >> 1].date;
    const arms = Array.from({ length: count }, (_, i) => ({ angle: i * TAU / count, parts: [] }));
    projects.sort((a, b) => middleDate(a).localeCompare(middleDate(b))).forEach((cluster, i) => arms[i % count].parts.push(cluster));
    for (const arm of arms) divide(arm);
    const loose = clusters.find(cluster => cluster.id === null);
    if (loose) fillCore(loose);
    return arms;
  }

  function divide(arm) {
    const weight = cluster => Math.sqrt(cluster.notes.length + 8);
    const total = arm.parts.reduce((sum, cluster) => sum + weight(cluster), 0);
    let from = INNER;
    for (const cluster of arm.parts) {
      cluster.arm = arm;
      cluster.from = from;
      from += weight(cluster) / total * (OUTER - INNER);
      cluster.to = from;
      fillStretch(cluster);
    }
  }

  // A `local` place is [x, z, height] before the disc has turned.
  function fillStretch(cluster) {
    const random = randomFrom(hash(String(cluster.id)));
    const { arm, from, to, notes } = cluster;
    // A crowded project spreads over a wider part of the arm.
    const width = 0.085 * clamp(Math.sqrt(notes.length / ((to - from) * 400)), 1, 1.7);
    const at = (t, side) => {
      const along = from + (to - from) * (0.07 + 0.86 * t);
      const angle = armAngle(arm, along);
      const r = along * (1 + side);
      return [Math.cos(angle) * r * R, Math.sin(angle) * r * R];
    };
    notes.forEach((note, i) => {
      // Try a few spots and keep the roomiest, so points stay separately clickable.
      let best = null;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const [x, z] = at(clamp((i + 0.5 + spread(random) * 1.6) / notes.length, 0, 1), spread(random) * width);
        let room = Infinity;
        for (let j = Math.max(0, i - 60); j < i; j += 1) room = Math.min(room, Math.hypot(x - notes[j].local[0], z - notes[j].local[1]));
        if (!best || room > best.room) best = { x, z, room };
      }
      note.local = [best.x, best.z, 8 + spread(random) * 16];
    });
    cluster.local = [...at(0.5, 0), 8];
  }

  function fillCore(cluster) {
    const random = randomFrom(11);
    const count = cluster.notes.length;
    const reach = clamp(0.135 * Math.sqrt(count / 60), 0.135, 0.2);
    cluster.local = [0, 0, 20];
    cluster.notes.forEach((note, i) => {
      const r = R * (0.05 + reach * Math.sqrt((i + 0.5) / count));
      const angle = i * 2.39996;
      note.local = [Math.cos(angle) * r, Math.sin(angle) * r, 16 + spread(random) * 26];
    });
  }

  // Which project's stretch lies at this radius of an arm, if any.
  const stretchAt = (arm, r) => arm.parts.find(cluster => r >= cluster.from && r < cluster.to) || null;

  Brain.layout = { R, swirl, armAngle, place, stretchAt };
})(globalThis.Brain ??= {});
