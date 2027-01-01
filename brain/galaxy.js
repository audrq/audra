// Starts the page: gets the notes, joins the parts and runs the frames. The other scripts only define things.
(Brain => {
  "use strict";

  const { byId, clamp, el } = Brain.base;
  const { TYPES, LOOSE_COLOR } = Brain.model;
  const { showNotice, fadeNotice } = Brain.panel;

  // Keep this width in step with galaxy.css.
  const COMPACT = 720;
  const SAMPLE = "sample-data.js";
  // One step of painting the disc; short enough to keep the page answering.
  const SLICE_MS = 20;
  // Shorter still when the galaxy is already on show and moving.
  const REPAINT_SLICE_MS = 7;
  // The disc is painted again only when a project has moved along its arm by more than this share of the radius.
  const SHIFT = 0.02;
  // The disc turns a few pixels a second, so it needs few frames until something else moves.
  const DRIFT_HOME_MS = 66;
  const DRIFT_NEAR_MS = 33;

  const lang = Brain.strings.pickLanguage(navigator.language);
  const t = Brain.strings.STRINGS[lang];
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  const dateFormat = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  function showDate(value) {
    if (!value) return t.noDate;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
  }

  function showTexts() {
    document.documentElement.lang = lang;
    document.title = t.pageTitle;
    for (const node of document.querySelectorAll("[data-text]")) node.textContent = t[node.dataset.text];
    for (const node of document.querySelectorAll("[data-label]")) node.setAttribute("aria-label", t[node.dataset.label]);
    for (const node of document.querySelectorAll("[data-placeholder]")) node.placeholder = t[node.dataset.placeholder];
  }

  // Only the kinds of notes that are really there; a page without sessions has no "session" in its legend.
  function showLegend(model) {
    const used = new Set(model.notes.map(note => note.type));
    byId("legend").replaceChildren(...TYPES.filter(type => used.has(type)).map(type => {
      const item = el("li");
      item.append(glyph(type), el("span", "", t.types[type]));
      return item;
    }));
  }
  const glyph = type => Brain.sprites.glyph(type, LOOSE_COLOR);

  // Loaded only without a server, so made-up notes can never appear among real ones.
  function loadSample() {
    return new Promise((resolve, reject) => {
      const script = el("script");
      script.src = SAMPLE;
      script.addEventListener("load", () => resolve(Brain.sampleData));
      script.addEventListener("error", reject);
      document.head.append(script);
    });
  }

  function paintInSlices(steps, sliceMs, done) {
    const slice = () => {
      const end = performance.now() + sliceMs;
      let step = steps.next();
      while (!step.done && performance.now() < end) step = steps.next();
      if (step.done) done(step.value);
      else setTimeout(slice);
    };
    setTimeout(slice);
  }

  // Which project lies where along the arms.
  const stretchesOf = arms => arms.map(arm => arm.parts.map(({ id, from, to }) => ({ id, from, to })));
  const sameStretches = (a, b) => a.length === b.length && a.every((parts, i) => parts.length === b[i].length
    && parts.every((part, j) => part.id === b[i][j].id && Math.abs(part.from - b[i][j].from) < SHIFT && Math.abs(part.to - b[i][j].to) < SHIFT));

  // The part of the screen that the interface leaves open.
  function freeArea(view) {
    const panelOpen = !byId("panel").hidden;
    const dropOpen = !byId("drop").hidden;
    const area = { left: 0, right: view.w, top: 0, bottom: view.h };
    if (view.compact) {
      area.top = 60;
      area.bottom = panelOpen ? view.h * 0.44 : view.h - 88;
      if (!panelOpen && dropOpen) area.top = Math.min(byId("finder").getBoundingClientRect().bottom + 8, area.bottom - 140);
      return area;
    }
    if (dropOpen) area.left = 372;
    if (panelOpen) area.right = view.w - 424;
    // Too narrow for both: the panel matters more than the list.
    if (area.right - area.left < 240) area.left = 0;
    area.bottom -= 44;
    area.top = 12;
    return area;
  }

  // Shows one set of notes. `connection` is null for sample data and when the server gave no notes.
  // `reload` gets the notes again after the brain has grown.
  function open(data, { connection = null, reportProblem = () => {}, reload = connection?.graph } = {}) {
    const model = Brain.model.build(data, t);
    const view = { w: 1, h: 1, focal: 1, compact: false, calm: calm.matches };
    const state = {
      selected: null, hovered: null, active: null, held: false, paused: false,
      // A project gets the focus from the pointer, from the keyboard on its name, or from the list.
      pointed: null, named: null, listed: null, focus: null,
      searching: false, typed: false, hits: 0,
      // live: the event on show, { kind, notes: Map of note to rank, age, due, quiet }.
      live: null, empty: Boolean(data) && !model.notes.length,
    };
    const area = () => freeArea(view);
    const app = { t, model, view, state, connection, reportProblem, showDate, relight, wake, area, coverNames, reload, grow, hurry, isGrowing: () => Boolean(growth) };
    const camera = app.camera = Brain.camera.create(view, area, refitted => {
      if (refitted) coverNames();
      wake();
    });
    const scene = app.scene = Brain.scene.create({ canvas: byId("sky"), view, camera, model, state });
    const names = app.names = Brain.names.create({
      holder: byId("names"), view, camera, model, freeArea: area,
      onFocus(cluster) {
        state.named = cluster;
        relight();
      },
      onChoose: cluster => app.flyToCluster(cluster),
    });
    const finder = app.finder = Brain.finder.create(app);
    const panel = Brain.panel.create(app);
    app.openNote = panel.open;
    app.closeNote = panel.close;
    app.flyToCluster = cluster => {
      panel.close();
      camera.flyToCluster(cluster);
    };
    const pointer = Brain.pointer.create(app);
    const live = app.live = Brain.live.create(app);
    const pacer = Brain.pacer.create(Brain.scene.LEVELS.length);

    let frameId = 0;
    let timer = 0;
    let last = 0;
    let ready = false;
    let wasQuick = false;
    let growth = null;
    // Whether the disc has been painted for the notes that are on their way.
    let prepared = true;
    let painting = false;
    let painted = null;

    function coveredBy(id) {
      const box = byId(id).getBoundingClientRect();
      return box.width ? { x: box.left, y: box.top, w: box.width, h: box.height } : null;
    }

    // Keeps the names clear of the interface.
    function coverNames() {
      app.names.refit(["finder", "legend", "controls", "panel", ...(app.live?.speaking ? ["live"] : [])].map(coveredBy).filter(Boolean));
      wake();
    }

    // Sets how bright everything should be: matches over other notes, the focused project over the others.
    function relight() {
      const focus = state.focus = state.pointed || state.named || state.listed;
      const others = state.typed ? 0.12 : 0.45;
      const found = state.live && !state.live.quiet ? state.live.notes : null;
      for (const note of model.notes) note.goal = (note.hit && (!found || found.has(note)) ? 1 : others) * (focus && note.cluster !== focus ? 0.4 : 1);
      for (const cluster of model.clusters) {
        const matched = !state.searching || cluster.notes.some(note => note.hit);
        cluster.goal = cluster === focus ? 1 : matched ? (focus ? 0.4 : 1) : 0;
        cluster.glowGoal = cluster === focus ? 1 : 0;
      }
      wake();
    }

    const animated = () => ready && !state.paused && !calm.matches && !state.held;
    const drifting = () => animated() && !state.selected && !state.hovered && !state.focus;

    function wake() {
      if (document.hidden) return;
      clearTimeout(timer);
      timer = 0;
      frameId ||= requestAnimationFrame(frame);
    }

    // Asks for the next frame only as soon as it is needed; with nothing moving there is none.
    function schedule(quick) {
      if (frameId) return;
      if (quick) wake();
      else if (drifting()) timer = setTimeout(wake, camera.atHome ? DRIFT_HOME_MS : DRIFT_NEAR_MS);
      else if (animated() && (state.selected || state.typed || state.live)) timer = setTimeout(wake, DRIFT_NEAR_MS);
      else last = 0;
    }

    function frame(now) {
      frameId = 0;
      const passed = last ? Math.min(0.15, (now - last) / 1000) : 1 / 60;
      const turning = drifting();
      // Painting the disc slows the frames for a moment, which says nothing about the drawing.
      if (last && wasQuick && !painting && pacer.add(now - last)) scene.resize(pacer.level);
      last = now;
      const flying = camera.step(passed, { drifting: turning, held: state.held, ready });
      const growing = growth ? stepGrowth(passed) : false;
      scene.placeNotes();
      const flaring = live.step(passed);
      const fading = scene.fade(passed);
      const moving = flying || state.held;
      scene.draw({ moving, drifting: turning, animated: animated(), passed });
      const naming = names.draw(scene.ctx, { moving, passed, selected: state.selected, focus: state.focus });
      const labelling = live.draw(scene.ctx, passed);
      pointer.placeTip();
      wasQuick = flying || growing || flaring || fading || naming || labelling;
      schedule(wasQuick);
    }

    function stepGrowth(passed) {
      const moved = growth.step(passed, state.paused);
      scene.placeNotes(true);
      showCount(model.notes.length - growth.left);
      // The projects have their stretches now; the last notes may take another minute.
      if (!prepared && !growth.sliding) {
        prepared = true;
        camera.refit();
        repaint();
      }
      if (!growth.finished) return moved;
      growth = null;
      live.settled();
      return false;
    }

    // Shows notes that are wanted now even if it isn't their turn yet.
    function hurry(notes) {
      growth?.hurry(notes);
      wake();
    }

    function showCount(count) {
      const text = t.inScope(count);
      if (byId("count").textContent !== text) byId("count").textContent = text;
    }

    function showInterface() {
      showLegend(model);
      for (const id of ["finder", "edge", "names"]) byId(id).hidden = !model.notes.length;
    }

    // Takes in the notes of a changed brain without starting over. Gives the number of new ones.
    function grow(data) {
      if (!Array.isArray(data?.notes)) throw new Error("no notes");
      const standing = new Map([...model.clusters, ...model.notes].map(item => [item, item.local]));
      const wasEmpty = state.empty;
      Object.assign(model, Brain.model.build(data, t, model));
      const added = model.notes.filter(note => !standing.has(note));
      state.empty = !model.notes.length;
      const isGone = note => note && model.byId.get(note.id) !== note;
      if (isGone(state.selected)) panel.close();
      if (isGone(state.active)) state.active = null;
      if (isGone(state.hovered)) pointer.leave();
      growth = Brain.growth.create(model, standing, view, live.landed);
      prepared = false;
      showInterface();
      if (wasEmpty && !state.empty) {
        document.body.classList.add("first-notes");
        fadeNotice(t);
      } else if (state.empty && !wasEmpty) showNotice(t, "empty");
      names.sync();
      scene.refresh();
      finder.refresh(added);
      relight();
      coverNames();
      return added.length;
    }

    // Paints the disc if its arms no longer match the notes. The old one stays on show until then.
    function repaint() {
      const stretches = stretchesOf(model.arms);
      if (painting || (painted && sameStretches(painted, stretches))) return;
      painting = true;
      paintInSlices(Brain.disc.paint({ clusters: model.clusters, arms: model.arms }, small), painted ? REPAINT_SLICE_MS : SLICE_MS, art => {
        painting = false;
        painted = stretches;
        ready = true;
        scene.setArt(art);
        wake();
        // The brain may have grown meanwhile. While its projects still move, the end of that asks again.
        if (prepared) repaint();
      });
    }

    function resize() {
      view.w = Math.max(1, innerWidth);
      view.h = Math.max(1, innerHeight);
      view.focal = Math.max(view.w, view.h) * 0.9;
      view.compact = view.w <= COMPACT;
      scene.resize(pacer.level);
      names.measure();
      camera.refit();
    }

    function showMotion() {
      byId("motion").hidden = calm.matches;
      byId("motion").textContent = state.paused ? t.resume : t.pause;
    }

    byId("motion").addEventListener("click", () => {
      state.paused = !state.paused;
      showMotion();
      wake();
    });
    byId("reset").addEventListener("click", () => {
      panel.close();
      camera.goHome();
    });
    calm.addEventListener("change", () => {
      view.calm = calm.matches;
      if (view.calm) camera.jump();
      showMotion();
      camera.refit();
    });
    addEventListener("resize", resize);
    document.addEventListener("visibilitychange", () => {
      cancelAnimationFrame(frameId);
      clearTimeout(timer);
      frameId = timer = last = 0;
      wake();
    });
    addEventListener("keydown", event => {
      if (!model.notes.length) return;
      if (event.key === "/" && document.activeElement !== byId("query") && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        finder.focus();
      } else if (event.key === "Escape" && !event.isComposing) {
        if (state.selected) panel.close();
        else finder.escape();
      }
    });
    // Any input ends the opening flight and hands the view to the user.
    for (const type of ["pointerdown", "wheel", "keydown", "input"]) {
      addEventListener(type, () => {
        live.touch();
        if (!camera.inIntro) return;
        camera.jump();
        wake();
      }, { capture: true, passive: true });
    }

    showInterface();
    showCount(model.notes.length);
    scene.placeNotes();
    showMotion();
    resize();
    camera.jump();
    if (!view.calm) camera.startIntro();
    finder.render();
    const small = Math.min(view.w, view.h) <= COMPACT && Math.max(view.w, view.h) <= 1000;
    repaint();
    return app;
  }

  // Plays the made-up events the same way as those of a server.
  function openDemo({ start: empty, steps }) {
    let graph = empty;
    showNotice(t, "empty");
    const { live } = open(empty, { reload: async () => graph });
    function play([step, ...rest]) {
      if (!step) return;
      setTimeout(async () => {
        graph = step.graph || graph;
        await live.take([step.event]);
        play(rest);
      }, step.wait);
    }
    play(steps);
  }

  async function start() {
    showTexts();
    byId("notice-reload").addEventListener("click", () => location.reload());
    // A new code typed or pasted into an open tab starts over with it.
    addEventListener("hashchange", () => location.hash.length > 1 && location.reload());
    const connection = Brain.connection.create({ fetch: (...args) => fetch(...args), location, history, storage: () => sessionStorage });
    const { graph, sample, demo, reason } = await connection.connect({ onSlow: () => showNotice(t, "waiting") });
    showNotice(t, reason || null);
    if (sample) {
      byId("sample").hidden = false;
      const data = await loadSample();
      return demo ? openDemo(Brain.sampleDemo()) : open(data);
    }
    if (reason) return open(null);
    const reportProblem = problem => showNotice(t, problem, { small: true });
    if (!Array.isArray(graph?.notes) || !graph.notes.length) showNotice(t, "empty");
    const { live, model } = open(graph, { connection, reportProblem });
    // An empty page keeps its own notice until there is something worse to say.
    let hadProblem = false;
    connection.watch(document, problem => {
      if (problem || model.notes.length) reportProblem(problem);
      else if (hadProblem) showNotice(t, "empty");
      hadProblem = Boolean(problem);
    });
    connection.follow(document, { onEvents: live.take, onReset: live.reset });
  }

  start();
})(globalThis.Brain ??= {});
