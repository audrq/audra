// Project names around the galaxy. The names are buttons, so the keyboard and screen readers reach them; the lines
// that lead to them are drawn on the canvas.
(Brain => {
  "use strict";

  const { TAU, WHITE, clamp, mix, rgba, el } = Brain.base;

  // So many names fit around the whole galaxy; coming closer makes room for more.
  const MOST = { wide: 16, compact: 8 };
  const GAP = 10;
  const COARSE = 3;
  // No line is longer than this share of the screen.
  const FARTHEST = 0.4;
  const MOVING_S = 0.15;
  const RESTING_S = 1.2;

  const crosses = (a, b, c, d) => {
    const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
  };
  const cutsBox = (a, b, box) => crosses(a, b, { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h })
    || crosses(a, b, { x: box.x + box.w, y: box.y }, { x: box.x, y: box.y + box.h });
  const overlap = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  // Where a leader line from a point meets a box.
  const touch = (box, at) => ({ x: clamp(at.x, box.x, box.x + box.w), y: clamp(at.y, box.y, box.y + box.h) });

  // The clusters worth naming: the focused one first, then those with the most notes.
  function choose(clusters, { most, focus }) {
    const weight = cluster => (cluster === focus ? Infinity : cluster.notes.length);
    return clusters.slice().sort((a, b) => (weight(a) === weight(b) ? 0 : weight(b) - weight(a))).slice(0, most);
  }

  // Whether the segment a-b passes through the circle.
  function cutsCircle(a, b, circle) {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const along = clamp(((circle.x - a.x) * dx + (circle.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    return Math.hypot(a.x + dx * along - circle.x, a.y + dy * along - circle.y) < circle.reach;
  }

  // How bad a place is for a name, or Infinity when it is taken or already worse than `limit`.
  // `reach` is the size of the screen: a line is only so long in proportion to it. `ease` softens the price of the
  // disc where there is hardly any other sky.
  function costOf(box, cluster, limit, { placed, blocked, radiusAt, core, reach, ease }) {
    const { x, y, w, h } = box;
    const { point, box: had } = cluster;
    const end = touch(box, point);
    const length = Math.hypot(end.x - point.x, end.y - point.y);
    if (length < 26 || length > reach * FARTHEST) return Infinity;
    // Short lines cost their length; long ones ever more, so that no name goes to the other end of the galaxy.
    let cost = length + length * length / (reach * 0.25);
    // Staying near the old place keeps names from jumping about.
    if (had) cost += Math.min(70, Math.hypot(had.x - x, had.y - y) * 0.3);
    if (cost >= limit) return Infinity;
    if (blocked.some(other => overlap(box, other, 8)) || placed.some(other => overlap(box, other.box, GAP))) return Infinity;
    let least = Infinity;
    for (const px of [x, x + w / 2, x + w]) for (const py of [y, y + h]) least = Math.min(least, radiusAt(px, py));
    if (least < 1.02) cost += (500 + 3000 * (1.02 - least)) * ease;
    if (core && Math.hypot(x + w / 2 - core.x, y + h / 2 - core.y) < core.reach + w / 2) cost += 900;
    // A line through the bright core is lost in it.
    if (core && cutsCircle(point, end, core)) cost += 400;
    for (const other of placed) {
      if (crosses(point, end, other.point, other.end)) cost += 260;
      if (cutsBox(other.point, other.end, box) || cutsBox(point, end, other.box)) cost += 700;
    }
    return cost;
  }

  // Finds open sky near each cluster: off the disc, clear of the interface, other names and their lines. Returns a
  // map of boxes; a cluster without one has no name for now.
  // Clusters need { point: { x, y }, nameWidth }; space is { area, blocked, radiusAt, core, height, step, most, focus }.
  function arrange(clusters, space) {
    const { area, height: h, step: [stepX, stepY] } = space;
    const placed = [];
    const boxes = new Map();
    const chosen = choose(clusters, space);
    const reach = Math.max(area.right - area.left, area.bottom - area.top);
    const surroundings = {
      ...space, placed, reach,
      ease: clamp((reach - 500) / 800, 0.1, 1),
    };
    // The best place for a cluster that is not yet in `placed`, if it costs less than `bestCost`.
    function find(cluster, bestCost = Infinity) {
      const w = cluster.nameWidth;
      const [left, right, top, bottom] = [area.left + 10, area.right - w - 10, area.top + 6, area.bottom - h - 4];
      let best = null;
      const scan = (x0, x1, y0, y1, pace) => {
        for (let y = Math.max(top, y0); y <= Math.min(bottom, y1); y += stepY * pace) {
          for (let x = Math.max(left, x0); x <= Math.min(right, x1); x += stepX * pace) {
            const box = { x, y, w, h };
            const cost = costOf(box, cluster, bestCost, surroundings);
            if (cost < bestCost) [best, bestCost] = [box, cost];
          }
        }
      };
      // The whole area coarsely, then finely around the best place: looking everywhere finely would cost a frame.
      scan(left, right, top, bottom, COARSE);
      if (!best) return null;
      const { x, y } = best;
      const [aroundX, aroundY] = [stepX * (COARSE - 1), stepY * (COARSE - 1)];
      scan(x - aroundX, x + aroundX, y - aroundY, y + aroundY, 1);
      return best;
    }
    const entryOf = (cluster, box) => ({ cluster, box, point: cluster.point, end: touch(box, cluster.point) });
    const order = chosen.sort((a, b) => (b === space.focus) - (a === space.focus) || (b.to || 0) - (a.to || 0));
    for (const cluster of order) {
      const best = find(cluster);
      if (!best) continue;
      boxes.set(cluster, best);
      placed.push(entryOf(cluster, best));
    }
    // A second look, now that every name is known: each one moves if that is cheaper, and a name that found no place
    // tries again among the others that have settled.
    for (const cluster of order) {
      const at = placed.findIndex(entry => entry.cluster === cluster);
      const [old] = at < 0 ? [null] : placed.splice(at, 1);
      const best = find(cluster, old ? costOf(old.box, cluster, Infinity, surroundings) : Infinity) || old?.box;
      if (!best) continue;
      boxes.set(cluster, best);
      placed.splice(at < 0 ? placed.length : at, 0, entryOf(cluster, best));
    }
    return boxes;
  }

  // onFocus(cluster or null) follows the keyboard focus; onChoose(cluster) means Enter.
  function create({ holder, view, camera, model, freeArea, onFocus, onChoose }) {
    const { R } = Brain.layout;
    const shade = Brain.sprites.shade();
    const spot = {};
    let blocked = [];
    let due = 0;
    let wasMoving = false;
    let lastSelected = null;
    let lastFocus = null;

    let named = [];

    function addButton(cluster) {
      const button = el("button", "name", cluster.name);
      button.type = "button";
      button.style.color = rgba(mix(cluster.color, WHITE, 0.5), 1);
      button.addEventListener("focus", () => onFocus(cluster));
      button.addEventListener("blur", () => onFocus(null));
      button.addEventListener("click", () => onChoose(cluster));
      cluster.button = button;
      cluster.nameLight = 0;
      cluster.shown = cluster.box = null;
      holder.append(button);
      cluster.nameWidth = button.offsetWidth;
    }

    // Adds and removes only what has changed, so the keyboard focus stays where it is.
    function sync() {
      for (const cluster of named) if (!model.clusters.includes(cluster)) cluster.button.remove();
      for (const cluster of model.clusters) if (!named.includes(cluster)) addButton(cluster);
      named = model.clusters.slice();
    }
    sync();

    // After a change of the window size, and so perhaps of the text size.
    function measure() {
      for (const cluster of model.clusters) {
        cluster.nameWidth = cluster.button.offsetWidth;
        cluster.shown = cluster.box = null;
      }
    }

    function refit(boxes) {
      blocked = boxes;
      due = 0;
    }

    function rearrange({ selected, focus }) {
      const area = freeArea();
      const wanted = selected ? new Set([selected.cluster, focus, ...selected.links.map(link => link.note.cluster)]) : null;
      const inView = model.clusters.filter(c => c.visible && c.sx > area.left && c.sx < area.right && c.sy > area.top && c.sy < area.bottom
        && (!wanted || wanted.has(c)));
      const boxes = arrange(inView, {
        area, blocked, focus, radiusAt: camera.radiusAt,
        core: camera.project(0, 0, 0, spot) ? { x: spot.sx, y: spot.sy, reach: R * 0.2 * spot.scale } : null,
        height: view.compact ? 20 : 24, step: view.compact ? [9, 9] : [18, 13],
        most: Math.round((view.compact ? MOST.compact : MOST.wide) * Math.max(1, camera.homeDist / camera.dist)),
      });
      for (const cluster of model.clusters) cluster.box = boxes.get(cluster) || null;
    }

    // Slides a name to its new place. True while it is still on its way.
    function slide(cluster, passed) {
      const { box } = cluster;
      const change = view.calm ? 1 : passed * 3.5;
      const light = clamp(cluster.nameLight + (box ? change : -change), 0, 1);
      const fading = light !== cluster.nameLight;
      cluster.nameLight = light;
      if (!box) {
        if (!light) cluster.shown = null;
        return fading;
      }
      cluster.shown ??= { ...box };
      const { shown } = cluster;
      const gap = Math.hypot(box.x - shown.x, box.y - shown.y);
      const ease = view.calm || gap < 0.5 ? 1 : 1 - Math.exp(-passed * 7);
      shown.x += (box.x - shown.x) * ease;
      shown.y += (box.y - shown.y) * ease;
      return fading || ease < 1;
    }

    function drawLine(ctx, { shown: { x, y, w, h }, point, color }, light) {
      const end = touch({ x: x - 5, y, w: w + 10, h }, point);
      ctx.globalAlpha = light * 0.62;
      ctx.strokeStyle = ctx.fillStyle = rgba(mix(color, WHITE, 0.35), 1);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(point.x, point.y, 2.2, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = light;
      ctx.drawImage(shade, x - 22, y - 14, w + 44, h + 28);
    }

    function showButton({ button, shown }, light) {
      const place = shown && light ? "translate(" + shown.x.toFixed(1) + "px," + shown.y.toFixed(1) + "px)" : "";
      const opacity = place ? light.toFixed(2) : "0";
      if (button.place === place && button.light === opacity) return;
      button.place = place;
      button.light = opacity;
      if (place) button.style.transform = place;
      button.style.opacity = opacity;
      // A hidden element would lose the keyboard focus, so the focused one only turns transparent.
      button.style.visibility = place || button === document.activeElement ? "visible" : "hidden";
    }

    // Returns true while names are still moving or fading.
    function draw(ctx, { moving, passed, selected, focus }) {
      if (camera.inIntro) return false;
      for (const cluster of model.clusters) cluster.point = { x: cluster.sx, y: cluster.sy };
      due -= passed;
      // A name that is already there stays put when the pointer reaches it.
      if (moving !== wasMoving || selected !== lastSelected || (focus !== lastFocus && focus && !focus.box)) due = 0;
      [wasMoving, lastSelected, lastFocus] = [moving, selected, focus];
      if (due <= 0) {
        rearrange({ selected, focus });
        due = moving ? MOVING_S : RESTING_S;
      }
      let busy = false;
      const drawn = [];
      for (const cluster of model.clusters) {
        busy = slide(cluster, passed) || busy;
        // Names on their way could cross; the later one then waits and fades in again.
        const free = cluster.shown && cluster.visible && !drawn.some(other => overlap(cluster.shown, other, 2));
        if (cluster.shown && !free) {
          cluster.nameLight = 0;
          if (cluster.box) Object.assign(cluster.shown, cluster.box);
          busy ||= Boolean(cluster.box && cluster.visible);
        }
        cluster.visibleLight = free ? cluster.nameLight * (0.35 + 0.65 * cluster.lit) : 0;
        if (!free) continue;
        drawn.push(cluster.shown);
        drawLine(ctx, cluster, cluster.visibleLight);
      }
      for (const cluster of model.clusters) showButton(cluster, cluster.visibleLight);
      return busy;
    }

    const at = (x, y) => model.clusters.find(({ shown: b, visibleLight }) => b && visibleLight
      && x >= b.x - 8 && x <= b.x + b.w + 8 && y >= b.y - GAP && y <= b.y + b.h + GAP);

    // Every place that a name or the interface takes.
    const taken = () => [...blocked, ...model.clusters.filter(cluster => cluster.shown && cluster.visibleLight).map(cluster => cluster.shown)];

    return { measure, refit, draw, at, sync, taken };
  }

  Brain.names = { arrange, create };
})(globalThis.Brain ??= {});
