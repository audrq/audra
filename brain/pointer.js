// Mouse, touch and keyboard on the galaxy itself, and the small label next to the note under the pointer.
(Brain => {
  "use strict";

  const { byId, clamp } = Brain.base;

  const DOUBLE_MS = 350;

  // app: { t, state, view, camera, scene, names, relight, wake, openNote, closeNote, flyToCluster }.
  function create(app) {
    const { t, state, view, camera, scene, names } = app;
    const sky = byId("sky");
    const tip = byId("tip");
    const pointers = new Map();
    let tipSize = [0, 0];
    let press = null;
    let lastTap = null;

    // Marks the note under the pointer and brightens the arm it belongs to.
    function hover(note, cluster = note?.cluster || null) {
      if (note === state.hovered && cluster === state.pointed) return;
      if (note !== state.hovered) {
        state.hovered = note;
        tip.hidden = !note;
        if (note) {
          byId("tip-title").textContent = note.title;
          byId("tip-meta").textContent = t.types[note.type] + " · " + note.cluster.name;
          tipSize = [tip.offsetWidth, tip.offsetHeight];
        }
      }
      state.pointed = cluster;
      sky.classList.toggle("over", Boolean(cluster));
      app.relight();
    }

    function placeTip() {
      const note = state.hovered;
      if (!note) return;
      if (!note.visible) return hover(null);
      const gap = scene.noteRadius(note) * 2 + 16;
      const [w, h] = tipSize;
      const x = note.sx + gap + w > view.w - 8 ? note.sx - gap - w : note.sx + gap;
      const y = clamp(note.sy - h / 2, 8, Math.max(8, view.h - h - 8));
      tip.style.transform = "translate(" + Math.round(clamp(x, 8, Math.max(8, view.w - w - 8))) + "px," + Math.round(y) + "px)";
    }

    function pinch(event, before, now) {
      const [, other] = [...pointers].find(([id]) => id !== event.pointerId);
      const gap = p => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y));
      camera.pan((now.x - before.x) / 2, (now.y - before.y) / 2);
      camera.zoomAt(gap(before) / gap(now), (now.x + other.x) / 2, (now.y + other.y) / 2);
    }

    function drag(event, before) {
      const now = { x: event.clientX, y: event.clientY };
      if (!press.moved && Math.hypot(now.x - press.x, now.y - press.y) < 5) return;
      if (!press.moved) {
        press.moved = true;
        hover(null);
        sky.classList.add("held");
      }
      if (pointers.size === 2) pinch(event, before, now);
      else if (pointers.size === 1 && press.pan) camera.pan(now.x - before.x, now.y - before.y);
      else if (pointers.size === 1) camera.rotate(now.x - before.x, now.y - before.y);
      pointers.set(event.pointerId, now);
    }

    function tap({ clientX: x, clientY: y, timeStamp: time, pointerType }) {
      if (lastTap && time - lastTap.time < DOUBLE_MS && Math.hypot(x - lastTap.x, y - lastTap.y) < 24) {
        // The first tap may already have moved the view, so use what was under it then.
        if (lastTap.cluster) app.flyToCluster(lastTap.cluster);
        lastTap = null;
        return;
      }
      const named = names.at(x, y);
      const note = named ? null : scene.noteAt(x, y, pointerType === "touch" ? 16 : 7);
      lastTap = { x, y, time, cluster: named || (note || scene.noteAt(x, y, 60))?.cluster };
      if (named) app.flyToCluster(named);
      else if (note) app.openNote(note);
      else app.closeNote();
    }

    function release(event) {
      if (!pointers.delete(event.pointerId) || pointers.size) return;
      const { moved, pan } = press;
      press = null;
      state.held = false;
      sky.classList.remove("held");
      app.wake();
      if (event.type === "pointerup" && !moved && !pan) tap(event);
    }

    sky.addEventListener("pointerdown", event => {
      sky.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      state.held = true;
      if (pointers.size === 1) press = { x: event.clientX, y: event.clientY, moved: false, pan: event.button > 0 || event.shiftKey };
      else press.moved = true;
      app.wake();
    });
    sky.addEventListener("pointermove", event => {
      const before = pointers.get(event.pointerId);
      if (before) return drag(event, before);
      if (event.pointerType === "touch" || camera.inIntro) return;
      const named = names.at(event.clientX, event.clientY);
      if (named) hover(null, named);
      else hover(scene.noteAt(event.clientX, event.clientY, 7));
    });
    sky.addEventListener("pointerup", release);
    sky.addEventListener("pointercancel", release);
    sky.addEventListener("pointerleave", () => hover(null));
    sky.addEventListener("contextmenu", event => event.preventDefault());
    sky.addEventListener("wheel", event => {
      event.preventDefault();
      const lines = event.deltaMode === 1 ? 32 : 1;
      // Browsers report a trackpad pinch as ctrl + wheel with small steps.
      const amount = clamp(event.deltaY * lines, -160, 160) * (event.ctrlKey ? 0.008 : 0.0016);
      camera.zoomAt(Math.exp(amount), event.clientX, event.clientY);
    }, { passive: false });

    const KEYS = {
      ArrowLeft: () => camera.rotate(-24, 0), ArrowRight: () => camera.rotate(24, 0),
      ArrowUp: () => camera.rotate(0, -24), ArrowDown: () => camera.rotate(0, 24),
      "+": () => camera.zoomAt(0.85), "=": () => camera.zoomAt(0.85), "-": () => camera.zoomAt(1.18),
      0: () => camera.goHome(),
      Enter: () => state.focus && app.flyToCluster(state.focus),
    };
    sky.addEventListener("keydown", event => {
      if (event.ctrlKey || event.metaKey || event.altKey || !Object.hasOwn(KEYS, event.key)) return;
      event.preventDefault();
      KEYS[event.key]();
    });

    return { placeTip, leave: () => hover(null) };
  }

  Brain.pointer = { create };
})(globalThis.Brain ??= {});
