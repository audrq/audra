// The panel with one note, and the notices about the connection.
(Brain => {
  "use strict";

  const { byId, el } = Brain.base;
  const { glyph } = Brain.sprites;

  // app: { t, model, state, camera, connection or null, finder, showDate, relight, reportProblem }.
  function create(app) {
    const { t, state, camera, connection } = app;
    const panel = byId("panel");
    let returnTo = null;
    let returnHome = false;

    function showText(note, status) {
      byId("note-text").textContent = note.text;
      byId("note-more").textContent = status;
      byId("note-more").hidden = !status;
    }

    async function loadRest(note) {
      showText(note, t.textLoading);
      let status = "";
      try {
        const full = await connection.note(note.id);
        if (typeof full?.text === "string") note.text = full.text;
        note.truncated = false;
        // The local search has indexed the short text.
        note.fields = undefined;
      } catch ({ reason }) {
        status = reason === "missing" ? t.textGone : t.textFailed;
        if (reason !== "missing") app.reportProblem(reason);
      }
      // Another note may have been opened meanwhile.
      if (state.selected === note) showText(note, status);
    }

    function linkButton({ note, reason }, home) {
      const item = el("li");
      const button = el("button");
      button.type = "button";
      const meta = [reason, note.cluster === home ? "" : note.cluster.name].filter(Boolean).join(" · ");
      button.append(glyph(note.type, note.cluster.color), el("span", "", note.title), el("span", "meta", meta));
      button.addEventListener("click", () => open(note));
      item.append(button);
      return item;
    }

    function fill(note) {
      byId("note-kind").replaceChildren(glyph(note.type, note.cluster.color), el("span", "", t.types[note.type]));
      byId("note-title").textContent = note.title;
      const facts = [
        [t.project, note.cluster.name], [t.date, app.showDate(note.date)], [t.source, note.source], [t.tags, note.tags.join(", ")],
      ].filter(([, value]) => value);
      byId("note-facts").replaceChildren(...facts.flatMap(([name, value]) => [el("dt", "", name), el("dd", "", value)]));
      byId("links-title").textContent = t.links(note.links.length);
      byId("note-links").replaceChildren(...note.links.map(link => linkButton(link, note.cluster)));
      if (note.truncated && connection) loadRest(note);
      else showText(note, note.truncated ? t.textCut : "");
    }

    function open(note) {
      if (!state.selected) {
        returnTo = document.activeElement;
        returnHome = camera.atHome;
      }
      state.selected = note;
      app.hurry([note]);
      fill(note);
      panel.hidden = false;
      panel.scrollTop = 0;
      document.body.classList.add("panel-open");
      camera.flyToNote(note);
      byId("note-title").focus({ preventScroll: true });
      app.relight();
    }

    function close() {
      if (!state.selected) return;
      const inside = panel.contains(document.activeElement);
      state.selected = null;
      panel.hidden = true;
      document.body.classList.remove("panel-open");
      const { scope } = app.finder;
      if (scope && !state.typed) camera.flyToCluster(scope);
      else if (returnHome) camera.goHome();
      else camera.refit();
      if (inside) (returnTo?.isConnected ? returnTo : byId("sky")).focus({ preventScroll: true });
      app.relight();
    }
    byId("close").addEventListener("click", close);

    return { open, close };
  }

  // Says what is wrong and what to do. `kind` is a key of the notices, or null for none. `small` keeps the galaxy usable.
  function showNotice(t, kind, { small = false } = {}) {
    const notice = byId("notice");
    const [title, text] = t.notices[kind] || ["", ""];
    byId("notice-title").textContent = title;
    byId("notice-text").textContent = text;
    // A new start can't help an expired code, a stopped server or an empty brain.
    byId("notice-reload").hidden = !["slow", "failed"].includes(kind);
    notice.classList.toggle("small", small);
    // An empty brain is no problem to report: only a sentence in the sky.
    notice.classList.toggle("bare", kind === "empty");
    notice.classList.remove("gone");
    notice.hidden = !title;
  }

  // Lets the sentence of the empty brain fade before it goes.
  function fadeNotice(t) {
    byId("notice").classList.add("gone");
    setTimeout(() => showNotice(t, null), 700);
  }

  Brain.panel = { create, showNotice, fadeNotice };
})(globalThis.Brain ??= {});
