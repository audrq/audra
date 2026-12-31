// Shows what Claude does with the brain right now: a short line of text, flaring stars with their titles and a gentle
// turn of the camera. A new event replaces the one on show, so nothing ever queues up.
(Brain => {
  "use strict";

  const { WHITE, byId, clamp, cut, mix, rgba } = Brain.base;

  const SEARCH_MS = 900;
  const HOLD_MS = 6500;
  const NOTHING_MS = 2600;
  // Later than the fade of the line in galaxy.css.
  const CLEAR_MS = 500;
  // After this long without input the user is no longer busy with the page.
  const BUSY_MS = 5000;
  const STAGGER_S = 0.14;
  const FRAMED = 5;
  const LABELS = { wide: 6, compact: 3 };
  const LINE_CHARS = 90;
  const KINDS = ["search", "show", "grow"];

  const overlap = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

  // What a batch comes down to: whether the brain grew, by which notes, and the latest event, which is the one to show.
  function digest(events) {
    const known = (Array.isArray(events) ? events : []).filter(event => KINDS.includes(event?.kind));
    const grown = known.filter(event => event.kind === "grow");
    const names = new Set(grown.map(event => event.project ?? null));
    return {
      latest: known[known.length - 1] || null,
      grown: grown.length ? {
        project: names.size === 1 ? [...names][0] : null,
        added: new Set(grown.flatMap(event => (Array.isArray(event.added) ? event.added : []))).size,
      } : null,
    };
  }

  // A free place for a title beside, under or above its star, trying the side it had first. Null when there is none.
  function placeLabel({ x, y, gap }, { w, h }, area, taken, had = 0) {
    const sides = [[x + gap, y - h / 2], [x - gap - w, y - h / 2], [x - w / 2, y + gap], [x - w / 2, y - gap - h]];
    for (const side of [had, 0, 1, 2, 3]) {
      const box = { x: sides[side][0], y: sides[side][1], w, h };
      const inside = box.x >= area.left + 8 && box.x + w <= area.right - 8 && box.y >= area.top + 4 && box.y + h <= area.bottom - 4;
      if (inside && !taken.some(other => overlap(box, other, 4))) return { side, box };
    }
    return null;
  }

  // app: { t, model, state, view, camera, names, scene, finder, area, relight, wake, coverNames, reload, grow }.
  function create(app) {
    const { t, model, state, view, camera, names, scene } = app;
    const line = byId("live");
    const shade = Brain.sprites.shade();
    let timer = 0;
    let clearing = 0;
    let speaking = false;
    let touchedAt = -Infinity;
    // The titles on show and those still fading out: { note, text, wanted, light, side, w }.
    let labels = [];

    function say(text) {
      clearTimeout(clearing);
      line.textContent = text;
      line.classList.add("on");
      speaking = true;
      app.coverNames();
    }
    function hush() {
      if (!speaking) return;
      speaking = false;
      line.classList.remove("on");
      clearing = setTimeout(() => { line.textContent = ""; }, CLEAR_MS);
      app.coverNames();
    }

    // Whoever uses the page keeps the view and the selection; only the line and the flares are shown then.
    const engaged = () => state.held || state.paused || state.typed || Boolean(state.selected || state.named || app.finder.scope)
      || document.activeElement === byId("query") || performance.now() - touchedAt < BUSY_MS;

    function touch() {
      touchedAt = performance.now();
      if (!state.live || state.live.quiet) return;
      state.live.quiet = true;
      dropLabels();
      camera.stay();
      app.relight();
    }

    const dropLabels = () => labels.forEach(label => { label.wanted = false; });

    // `notes` flare in their order, best first.
    function light(kind, notes, size) {
      const quiet = engaged();
      state.live = { kind, notes: new Map(notes.map((note, i) => [note, i])), age: 0, due: view.calm ? Infinity : 0, quiet };
      notes.forEach((note, i) => { note.flareSize = Math.max(26, size - i * 2); });
      dropLabels();
      if (!quiet) {
        for (const note of notes.slice(0, view.compact ? LABELS.compact : LABELS.wide)) {
          const old = labels.find(label => label.note === note);
          if (old) old.wanted = true;
          else labels.push({ note, text: cut(note.title, view.compact ? 24 : 38), wanted: true, light: 0, side: 0, w: 0 });
        }
      }
      if (quiet) camera.stay();
      app.relight();
    }

    function visit(notes, least) {
      if (!notes.length) camera.leave();
      else if (!state.live.quiet && !view.calm) camera.visit(notes.slice(0, FRAMED), least);
    }

    function end() {
      state.live = null;
      dropLabels();
      camera.leave();
      hush();
      app.relight();
    }
    function after(ms, run) {
      clearTimeout(timer);
      timer = setTimeout(run, ms);
    }

    function showSearch({ query, results, total }) {
      const ids = Array.isArray(results) ? results : [];
      light("search", [], 0);
      say(t.live.searching(cut(String(query ?? ""), LINE_CHARS)));
      after(SEARCH_MS, () => {
        const found = ids.map(id => model.byId.get(id)).filter(Boolean);
        const count = Math.max(ids.length, Number(total) || 0);
        light("search", found, 44);
        visit(found, 560);
        say(count ? t.live.found(count) : t.live.none);
        after(count ? HOLD_MS : NOTHING_MS, end);
      });
    }

    function showNote({ id }) {
      const note = model.byId.get(id);
      if (!note) return;
      light("show", [note], 58);
      visit([note], 430);
      say(t.live.opened(cut(note.title, LINE_CHARS)));
      after(HOLD_MS, end);
    }

    function showGrowth(project, count) {
      if (!count) return;
      // The arrival of the notes is the show; an earlier search steps back for it.
      state.live = null;
      dropLabels();
      camera.leave();
      app.relight();
      say(t.live.grown(project ? cut(String(project), 40) : "", count));
      after(HOLD_MS, end);
    }

    // Takes a batch of events. Rejects when the new notes can't be loaded, so the caller can try the batch again.
    async function take(events) {
      const { grown, latest } = digest(events);
      const added = grown ? Math.max(grown.added, app.grow(await app.reload())) : 0;
      if (latest?.kind === "search") showSearch(latest);
      else if (latest?.kind === "show") showNote(latest);
      else if (grown) showGrowth(grown.project, added);
    }
    // The page has missed something, so it only makes sure that it has every note.
    async function reset() {
      app.grow(await app.reload());
    }

    // True while the next star is about to flare.
    function step(passed) {
      const { live } = state;
      if (!live || live.due > live.notes.size) return false;
      live.age += passed;
      live.due = 1 + live.age / STAGGER_S;
      return true;
    }

    // Draws the titles of the flaring stars. True while one is fading.
    function draw(ctx, passed) {
      if (!labels.length) return false;
      const size = view.compact ? 13 : 15;
      const area = app.area();
      const taken = names.taken();
      let busy = false;
      ctx.font = "600 " + size + 'px Constantia, "Iowan Old Style", "Palatino Linotype", Palatino, Charter, Georgia, serif';
      ctx.textBaseline = "middle";
      for (const label of labels) {
        const { note } = label;
        label.w ||= ctx.measureText(label.text).width;
        const star = { x: note.sx, y: note.sy, gap: scene.noteRadius(note) * 1.9 + 14 };
        const found = note.visible && placeLabel(star, { w: label.w, h: size + 7 }, area, taken, label.side);
        const goal = label.wanted && found && note.flare > 0.4 ? 1 : 0;
        const before = label.light;
        label.light = clamp(before + (goal ? passed : -passed) * 3, 0, 1);
        busy ||= label.light !== before;
        // Without a place there is nothing to draw at, and the title fades in again later.
        if (!found) label.light = 0;
        if (!label.light) continue;
        label.side = found.side;
        const { x, y, w, h } = found.box;
        taken.push(found.box);
        ctx.globalAlpha = label.light * 0.9;
        ctx.drawImage(shade, x - 18, y - 10, w + 36, h + 20);
        ctx.globalAlpha = label.light;
        ctx.fillStyle = rgba(mix(note.cluster.color, WHITE, 0.62), 1);
        ctx.fillText(label.text, x, y + h / 2);
      }
      ctx.globalAlpha = 1;
      labels = labels.filter(label => label.wanted || label.light);
      return busy;
    }

    return {
      take, reset, touch, step, draw,
      get speaking() {
        return speaking;
      },
    };
  }

  Brain.live = { digest, placeLabel, create };
})(globalThis.Brain ??= {});
