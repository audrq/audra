// Draws the galaxy. Three canvases keep a frame cheap: `deep` holds the soft disc at a lower resolution, `back` adds
// the points of light, and the visible one adds the notes. Each is redrawn only when something in it has changed.
(Brain => {
  "use strict";

  const { TAU, clamp, ramp, randomFrom } = Brain.base;
  const { R, armAngle } = Brain.layout;
  const { TILE } = Brain.disc;
  const { ROOM, SMALL } = Brain.sprites;

  const SIZE = { card: 5, decision: 4.2, lesson: 4.2, session: 3.2, memory: 3.8, document: 3.8 };
  const ACCENT = "rgb(255,214,150)";
  // Best first. ratio and pixels cap the canvas; rough and sharp are the pixels of the disc while the camera moves and
  // while it rests; points is the share of single stars, and links the number of quiet lines, drawn while it moves.
  const LEVELS = [
    { ratio: 2, pixels: 8.5e6, rough: 0.8e6, sharp: 1.7e6, points: 1, links: 900 },
    { ratio: 1.5, pixels: 5e6, rough: 0.5e6, sharp: 1.3e6, points: 0.6, links: 500 },
    { ratio: 1.25, pixels: 3e6, rough: 0.3e6, sharp: 0.9e6, points: 0.35, links: 250 },
    { ratio: 1, pixels: 1.8e6, rough: 0.16e6, sharp: 0.6e6, points: 0.15, links: 120 },
  ];
  // While only the disc turns, its soft picture needs no more than about 20 drawings a second.
  const DEEP_S = 0.045;

  function createStars() {
    const random = randomFrom(7);
    return Array.from({ length: 1100 }, () => {
      const y = random() * 2 - 1;
      const angle = random() * TAU;
      const flat = Math.sqrt(1 - y * y);
      return [Math.cos(angle) * flat, y, Math.sin(angle) * flat, 0.1 + Math.pow(random(), 6) * 0.8, random() < 0.1 ? 1.6 : 1];
    });
  }

  // An even choice when only some of the links are drawn.
  function shuffled(links) {
    const random = randomFrom(5);
    return links.map(link => [random(), link]).sort((a, b) => a[0] - b[0]).map(([, link]) => link);
  }

  // state: { selected, hovered, active, focus, searching, typed, hits, live, empty }.
  function create({ canvas, view, camera, model, state }) {
    const ctx = canvas.getContext("2d", { alpha: false });
    const [deep, back] = [0, 1].map(() => document.createElement("canvas"));
    const [deepCtx, backCtx] = [deep, back].map(layer => layer.getContext("2d", { alpha: false }));
    const [flare, bulge] = [Brain.sprites.flare(), Brain.sprites.bulge()];
    const stars = createStars();
    const spot = {};
    // With very many notes smaller stars keep the arms readable.
    const crowdNow = () => clamp(Math.pow(400 / Math.max(1, model.notes.length), 0.25), 0.62, 1);
    // turn: how far a newly painted disc has replaced the old one. arms: how much of the disc shows; little while empty.
    const light = { art: 0, turn: 1, crowd: crowdNow(), dim: state.empty ? 0.55 : 1, arms: state.empty ? 0.3 : 1 };
    let links = [];
    let level = LEVELS[0];
    let art = null;
    let oldArt = null;
    let ratio = 1;
    let clock = 0;
    let placedAt = null;
    let lens = null;
    let deepShare = 0;
    let deepAge = Infinity;
    let deepPose = "";
    let backPose = "";

    function resize(index) {
      level = LEVELS[index];
      const area = view.w * view.h;
      ratio = Math.min(Math.max(1, devicePixelRatio || 1), level.ratio, Math.sqrt(level.pixels / area));
      for (const layer of [canvas, back, deep]) {
        const scale = layer === deep ? shareOf(level.sharp) : ratio;
        layer.width = Math.max(1, Math.round(view.w * scale));
        layer.height = Math.max(1, Math.round(view.h * scale));
      }
      // The cleared disc must be redrawn by the very next draw, however young the last one was.
      deepPose = backPose = "";
      deepShare = 0;
      deepAge = Infinity;
    }
    const shareOf = pixels => Math.min(ratio, Math.sqrt(pixels / (view.w * view.h)));

    // The painted disc arrives some time after the page has opened, and fades in.
    // A later one replaces it smoothly.
    function setArt(painted) {
      oldArt = art;
      art = painted;
      light.turn = oldArt ? 0 : 1;
    }

    // Takes over the notes and links of the model after a change.
    function refresh() {
      // Painting every small star now means a sheet goes to the graphics card once, not after each new sprite.
      for (const note of model.notes) Brain.sprites.small(note.cluster, note.type);
      links = shuffled(model.links);
    }
    refresh();

    // moved: the notes have new places on the disc.
    function placeNotes(moved = false) {
      if (placedAt === camera.spin && !moved) return;
      placedAt = camera.spin;
      const cos = Math.cos(camera.discAngle());
      const sin = Math.sin(camera.discAngle());
      for (const item of [...model.clusters, ...model.notes]) {
        const [x, z, y] = item.local;
        item.x = x * cos - z * sin;
        item.y = y;
        item.z = x * sin + z * cos;
      }
    }

    // Moves every brightness towards its goal, also with reduced motion, where it takes the place of movement.
    // True while any of them is under way.
    function fade(dt) {
      let changed = false;
      const ease = (item, key, target, rate) => {
        const gap = target - item[key];
        if (!gap) return;
        item[key] = Math.abs(gap) < 0.004 ? target : item[key] + gap * (1 - Math.exp(-dt * rate));
        changed = true;
      };
      const { live } = state;
      const dim = state.typed ? 0.36 : state.selected ? 0.6 : state.focus || (live && !live.quiet) ? 0.68 : state.empty ? 0.55 : 1;
      // The first notes wake the galaxy slowly.
      ease(light, "dim", dim, light.arms < 1 ? 1.2 : 5);
      ease(light, "arms", state.empty ? 0.3 : 1, 1.2);
      ease(light, "art", art ? 1 : 0, 3);
      ease(light, "turn", 1, 2);
      if (light.turn === 1) oldArt = null;
      for (const cluster of model.clusters) ease(cluster, "glow", cluster.glowGoal, 8);
      // Only the lights so far change the picture behind the notes.
      if (changed) backPose = "";
      ease(light, "crowd", crowdNow(), 2);
      for (const cluster of model.clusters) ease(cluster, "lit", cluster.goal, 8);
      for (const note of model.notes) {
        ease(note, "lit", note.goal, 8);
        const flaring = live?.notes.get(note) < live?.due;
        // A note that has just arrived glows up and fades more gently than one that was found.
        ease(note, "flare", flaring ? 1 : note.shine, flaring ? 6 : note.move ? 1.8 : 2.5);
      }
      return changed;
    }

    // moving: the camera is under way or held. drifting: the disc turns.
    function draw({ moving, drifting, animated, passed }) {
      if (animated) clock += passed;
      camera.look();
      lens = camera.lens;
      drawDeep({ moving, drifting, passed });
      drawBack(moving);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.drawImage(back, 0, 0);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.globalCompositeOperation = "lighter";
      for (const item of model.notes) item.visible = camera.project(item.x, item.y, item.z, item);
      for (const item of model.clusters) item.visible = camera.project(item.x, item.y, item.z, item);
      drawLinks(moving);
      drawNotes();
      ctx.globalCompositeOperation = "source-over";
      drawMarks();
      ctx.globalAlpha = 1;
    }

    // ---------------------------------------------------------------- the disc

    // The painted discs with their strength; two of them while a new one replaces the old.
    const layers = () => [[oldArt, 1 - light.turn], [art, light.turn]].filter(([one]) => one).map(([one, share]) => [one, share * light.arms]);

    const poseKey = () => [...Object.values(lens), camera.spin].join();

    function drawDeep({ moving, drifting, passed }) {
      deepAge += passed;
      const share = shareOf(moving ? level.rough : level.sharp);
      const pose = [poseKey(), light.turn, light.arms].join();
      if (pose === deepPose && share === deepShare) return;
      if (drifting && !moving && share === deepShare && deepAge < DEEP_S) return;
      deepPose = pose;
      deepShare = share;
      deepAge = 0;
      backPose = "";
      const c = deepCtx;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = 1;
      c.fillStyle = "#040508";
      c.fillRect(0, 0, deep.width, deep.height);
      c.globalCompositeOperation = "lighter";
      for (const [{ disc }, strength] of layers()) drawTiles(disc, strength);
      drawBulge();
      c.globalCompositeOperation = "source-over";
      for (const [{ coreDust }, strength] of layers()) drawTiles(coreDust, 0.9 * strength);
    }

    // How something flat on the disc at `spot` lands on the screen: the transform of its two axes.
    function planeAt(angle) {
      const l = lens;
      const axis = (x, z) => {
        const flat = x * l.sinYaw + z * l.cosYaw;
        return [x * l.cosYaw - z * l.sinYaw, flat * l.sp, flat * l.cp];
      };
      const axes = [axis(Math.cos(angle), Math.sin(angle)), axis(-Math.sin(angle), Math.cos(angle))];
      return () => axes.flatMap(([right, down, near]) => {
        // Perspective makes an axis that comes nearer also move away from the centre.
        const pull = near / spot.depth;
        const across = right * spot.scale;
        const fall = down * spot.scale;
        return [across * l.cr - fall * l.sr + (spot.sx - l.cx) * pull, across * l.sr + fall * l.cr + (spot.sy - l.cy) * pull];
      });
    }

    // Draws a flat picture around `spot`, fading what is about to pass the camera.
    function drawFlat(c, scale, plane, reach, alpha, paint) {
      const near = clamp((spot.depth - reach * 0.9) / (reach * 1.4), 0, 1);
      const room = reach * 1.5 * spot.scale;
      if (!near || spot.sx < -room || spot.sy < -room || spot.sx > view.w + room || spot.sy > view.h + room) return;
      const [a, b, d, e] = plane();
      c.globalAlpha = near * alpha;
      c.setTransform(a * scale, b * scale, d * scale, e * scale, spot.sx * scale, spot.sy * scale);
      paint();
    }

    function drawTiles({ tiles, size }, alpha) {
      const angle = camera.discAngle();
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const plane = planeAt(angle);
      for (const { x, z, u, v, sheet } of tiles) {
        if (!camera.project(x * cos - z * sin, 0, x * sin + z * cos, spot)) continue;
        drawFlat(deepCtx, deepShare, plane, TILE, alpha, () => {
          deepCtx.drawImage(sheet, u, v, size, size, -TILE, -TILE, TILE * 2, TILE * 2);
        });
      }
    }

    // The core is a slightly flattened ball, so it swells above the disc when seen from low down.
    function drawBulge() {
      if (!camera.project(0, 6, 0, spot)) return;
      const wide = R * 0.62 * spot.scale * deepShare;
      const tall = wide * (0.62 + 0.38 * lens.sp);
      deepCtx.globalAlpha = clamp((spot.depth - 100) / 300, 0, 1);
      deepCtx.setTransform(lens.cr, lens.sr, -lens.sr, lens.cr, spot.sx * deepShare, spot.sy * deepShare);
      deepCtx.drawImage(bulge, -wide, -tall, wide * 2, tall * 2);
    }

    // ---------------------------------------------------------------- single points of light

    function drawBack(moving) {
      const pose = poseKey() + moving;
      if (pose === backPose) return;
      backPose = pose;
      const { w, h } = view;
      const c = backCtx;
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = 1;
      c.drawImage(deep, 0, 0, Math.round(w * deepShare), Math.round(h * deepShare), 0, 0, w, h);
      // Without the disc its core would look like a lone lamp.
      c.globalAlpha = 1 - light.dim * (0.3 + 0.7 * light.art);
      c.fillStyle = "#040508";
      c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = "lighter";
      for (const cluster of model.clusters) if (cluster.glow) drawArmGlow(cluster);
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawStars();
      for (const [{ points }, strength] of layers()) drawPoints(points, strength, moving ? level.points : 1);
    }

    // Brightens a project's whole stretch of the arm in its own colour.
    function drawArmGlow(cluster) {
      const picture = Brain.sprites.armGlow(cluster);
      const plane = planeAt(0);
      const blob = (x, z, reach, alpha) => {
        if (!camera.project(x, 0, z, spot)) return;
        drawFlat(backCtx, ratio, plane, reach, alpha * cluster.glow, () => backCtx.drawImage(picture, -reach, -reach, reach * 2, reach * 2));
      };
      if (!cluster.arm) return blob(0, 0, R * 0.3, 0.4);
      const { arm, from, to } = cluster;
      const count = clamp(Math.ceil((to - from) / 0.03), 3, 24);
      for (let i = 0; i < count; i += 1) {
        const r = from + (to - from) * (i + 0.5) / count;
        const angle = armAngle(arm, r) + camera.discAngle();
        const reach = 40 + 0.26 * r * R;
        // The arm winds, so it is about three times as long as the change in radius.
        const apart = (to - from) / count * 3.2 * R;
        blob(Math.cos(angle) * r * R, Math.sin(angle) * r * R, reach, clamp(0.75 * apart / reach, 0.06, 0.5));
      }
    }

    function drawStars() {
      const { w, h, focal } = view;
      const l = lens;
      backCtx.fillStyle = "#dfe4ea";
      for (const [x, y, z, shine, size] of stars) {
        const flat = x * l.sinYaw + z * l.cosYaw;
        const depth = -(y * l.sp + flat * l.cp);
        if (depth < 0.2) continue;
        const across = (x * l.cosYaw - z * l.sinYaw) / depth * focal;
        const down = (flat * l.sp - y * l.cp) / depth * focal;
        const sx = w / 2 + across * l.cr - down * l.sr;
        const sy = h / 2 + across * l.sr + down * l.cr;
        if (sx < 0 || sy < 0 || sx > w || sy > h) continue;
        backCtx.globalAlpha = shine * (0.4 + 0.6 * light.dim);
        backCtx.fillRect(sx, sy, size, size);
      }
    }

    // How strongly something at this depth shows; nearer is brighter.
    const nearness = depth => clamp(Math.pow(camera.dist / depth, 1.2), 0.35, 1.25);

    function drawPoints(points, layer, share) {
      const { w, h } = view;
      const cos = Math.cos(camera.discAngle());
      const sin = Math.sin(camera.discAngle());
      for (const { cluster, color, at } of points) {
        const strength = light.art * layer * (light.dim + (1.2 - light.dim) * (cluster ? cluster.glow : 0));
        backCtx.fillStyle = color;
        for (let i = 0; i < at.length * share; i += 1) {
          const [x, z, y, shine] = at[i];
          if (!camera.project(x * cos - z * sin, y, x * sin + z * cos, spot)) continue;
          if (spot.sx < 0 || spot.sy < 0 || spot.sx > w || spot.sy > h) continue;
          const size = clamp(spot.scale * 1.1, 0.8, 2);
          backCtx.globalAlpha = Math.min(0.9, shine * nearness(spot.depth)) * Math.min(1, strength) * clamp(spot.depth / 160, 0, 1);
          backCtx.fillRect(spot.sx, spot.sy, size, size);
        }
      }
    }

    // ---------------------------------------------------------------- links and notes

    // Projects the control point of the arc between two notes into `spot`.
    function arcTop(from, to) {
      const lift = 12 + Math.hypot(from.x - to.x, from.z - to.z) * 0.55;
      return from.visible && to.visible && camera.project((from.x + to.x) / 2, (from.y + to.y) / 2 + lift, (from.z + to.z) / 2, spot);
    }
    function isOff(from, to) {
      const { w, h } = view;
      const top = Math.min(from.sy, to.sy, spot.sy);
      const bottom = Math.max(from.sy, to.sy, spot.sy);
      return bottom < 0 || top > h || Math.max(from.sx, to.sx, spot.sx) < 0 || Math.min(from.sx, to.sx, spot.sx) > w;
    }
    // Several short paths are quicker to draw than one with thousands of curves.
    function strokeArcs(list, styles) {
      for (let i = 0; i < list.length; i += 64) {
        const path = new Path2D();
        for (const { from, to } of list.slice(i, i + 64)) {
          if (!arcTop(from, to) || isOff(from, to)) continue;
          path.moveTo(from.sx, from.sy);
          path.quadraticCurveTo(spot.sx, spot.sy, to.sx, to.sy);
        }
        for (const [width, alpha] of styles) {
          ctx.lineWidth = width;
          ctx.globalAlpha = alpha;
          ctx.stroke(path);
        }
      }
    }

    function drawLinks(moving) {
      const { selected, searching, typed } = state;
      const isBright = ({ from, to }) => (selected ? from === selected || to === selected : searching && from.hit && to.hit);
      const quiet = (selected || typed ? 0.05 : 0.15) * (camera.inIntro ? 0.3 : 1);
      ctx.strokeStyle = "#cddcf2";
      // Lines of notes that have just arrived fade in one by one.
      const shareOf = ({ from, to }) => Math.min(from.linked, to.linked);
      const [settled, fresh] = [[], []];
      for (const link of links) if (shareOf(link)) (shareOf(link) < 1 ? fresh : settled).push(link);
      strokeArcs(settled.slice(0, moving ? level.links : LEVELS[0].links), [[0.8, quiet]]);
      for (const link of fresh) strokeArcs([link], [[0.8, quiet * shareOf(link)]]);
      if (!selected && !searching) return;
      ctx.strokeStyle = ACCENT;
      const strong = selected ? 0.85 : typed ? 0.6 : 0.3;
      strokeArcs(settled.filter(isBright), [[5, selected ? 0.14 : 0.08], [1.2, strong]]);
      if (selected && !view.calm) drawGlints(selected);
    }

    // A glint runs from the selected note to each linked one.
    function drawGlints(selected) {
      selected.links.forEach(({ note }, i) => {
        if (!note.linked || !arcTop(selected, note)) return;
        const t = (clock * 0.22 + i * 0.37) % 1;
        const [p, q, r] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
        const x = p * selected.sx + q * spot.sx + r * note.sx;
        const y = p * selected.sy + q * spot.sy + r * note.sy;
        ctx.globalAlpha = Math.sin(t * Math.PI) * 0.8;
        ctx.drawImage(flare, x - 13, y - 13, 26, 26);
      });
    }

    function noteRadius(note) {
      // Up close there is room for the full size again.
      const size = SIZE[note.type] * (view.compact ? 0.85 : 1) * (light.crowd + (1 - light.crowd) * ramp(1.2, 3, note.scale));
      return clamp(size * Math.pow(note.scale, 0.6), size * 0.55, 13);
    }

    function drawNotes() {
      const { w, h } = view;
      const { selected, typed, hits } = state;
      const flares = typed ? clamp(24 / Math.max(1, hits), 0.35, 1) : 0;
      // Notes of one sheet are drawn together, so the graphics card keeps one picture at a time; the few large ones come last.
      const groups = [];
      const marked = [];
      for (const note of model.notes) {
        if (!note.visible || !note.here) continue;
        const half = noteRadius(note) * ROOM;
        if (note.sx < -half || note.sy < -half || note.sx > w + half || note.sy > h + half) continue;
        note.half = half;
        const group = half * 2 * ratio > 64 ? 0 : 1 + Brain.sprites.small(note.cluster, note.type).index;
        (groups[group] ??= []).push(note);
        if (note === selected || (flares && note.hit) || note.flare) marked.push(note);
      }
      let alpha = -1;
      const paint = (note, picture, ...from) => {
        const next = Math.min(1, nearness(note.depth) * Math.max(note.lit, note.flare)) * note.here;
        if (next !== alpha) ctx.globalAlpha = alpha = next;
        const { half } = note;
        ctx.drawImage(picture, ...from, note.sx - half, note.sy - half, half * 2, half * 2);
      };
      for (const note of groups.slice(1).flat()) {
        const { sheet, x, y } = Brain.sprites.small(note.cluster, note.type);
        paint(note, sheet, x, y, SMALL, SMALL);
      }
      for (const note of groups[0] ?? []) paint(note, Brain.sprites.largeStar(note.cluster, note.type), 0, 0, 200, 200);
      for (const note of marked) {
        const beat = view.calm ? 1 : 1 + 0.12 * Math.sin(clock * 2.2 + note.local[0]);
        const shine = (reach, strength) => {
          ctx.globalAlpha = strength;
          ctx.drawImage(flare, note.sx - reach, note.sy - reach, reach * 2, reach * 2);
        };
        if (note === selected) shine(46 * beat, 0.9);
        else if (flares && note.hit) shine((22 + 26 * flares) * beat, 0.85 * note.lit * note.here);
        if (!note.flare) continue;
        // Flares up a little beyond its size at first.
        const burst = !view.calm && state.live?.notes.has(note) ? 1 + 0.6 * Math.sin(note.flare * Math.PI) : 1;
        shine(note.flareSize * beat * burst, 0.9 * note.flare);
      }
    }

    // A telescope reticle: four short ticks around the note.
    function drawMarks() {
      const [opened] = state.live?.kind === "show" ? state.live.notes.keys() : [];
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
      for (const [note, strength] of [[state.active, 0.8], [state.hovered, 0.8], [state.selected, 1], [opened, opened?.flare]]) {
        if (!note || !note.visible) continue;
        const inner = noteRadius(note) * 1.9 + 5;
        ctx.globalAlpha = strength;
        ctx.beginPath();
        for (let i = 0; i < 4; i += 1) {
          const [x, y] = [Math.cos(i * TAU / 4 + TAU / 8), Math.sin(i * TAU / 4 + TAU / 8)];
          ctx.moveTo(note.sx + x * inner, note.sy + y * inner);
          ctx.lineTo(note.sx + x * (inner + 7), note.sy + y * (inner + 7));
        }
        ctx.stroke();
      }
    }

    // The note under a screen position; `reach` is how far off it may be.
    function noteAt(x, y, reach) {
      let best = null;
      let bestScore = Infinity;
      for (const note of model.notes) {
        if (!note.visible || note.here < 0.5 || (state.searching && !note.hit)) continue;
        const gap = Math.hypot(note.sx - x, note.sy - y) - noteRadius(note);
        if (gap > reach) continue;
        const score = Math.max(0, gap) + note.depth / camera.dist * 2;
        if (score < bestScore) [best, bestScore] = [note, score];
      }
      return best;
    }

    return { ctx, resize, setArt, refresh, placeNotes, fade, draw, noteAt, noteRadius };
  }

  Brain.scene = { LEVELS, create };
})(globalThis.Brain ??= {});
