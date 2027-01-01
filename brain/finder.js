// The search box and its list. With a server the server searches; without one the notes of the page are searched.
(Brain => {
  "use strict";

  const { byId, el } = Brain.base;
  const { glyph } = Brain.sprites;
  const { find, wordsOf, highlightsIn, excerptOf } = Brain.model;

  const PAGE = 60;
  const FLY_DELAY_MS = 120;

  // Appends the text to the node with its [start, end] parts marked.
  function marked(node, text, ranges) {
    let done = 0;
    for (const [start, end] of ranges) {
      if (!(start >= done && end > start && end <= text.length)) continue;
      node.append(text.slice(done, start), el("mark", "", text.slice(start, end)));
      done = end;
    }
    node.append(text.slice(done));
    return node;
  }

  // app: { t, model, state, view, camera, connection or null, showDate, relight, openNote, closeNote, reportProblem }.
  function create(app) {
    const { t, model, state, view, camera, connection } = app;
    const query = byId("query");
    const list = byId("results");
    const drop = byId("drop");
    let scope = null;
    let options = [];
    let activeIndex = -1;
    let shown = PAGE;
    let dismissed = true;
    let flight = 0;
    let dropRoom = 0;
    // Each match is { note, excerpt, highlights }; the last two are missing for local results.
    let matches = [];
    let message = "";

    const termsNow = () => wordsOf(query.value);
    const localMatches = terms => find(scope ? scope.notes : model.notes, terms, t).map(note => ({ note }));

    function matchesFrom(answer) {
      const results = Array.isArray(answer?.results) ? answer.results : [];
      const known = results.filter(({ id }) => model.byId.has(id));
      const found = known.map(({ id, excerpt, highlights }) => ({ note: model.byId.get(id), excerpt, highlights }))
        // The server can't filter by "no project".
        .filter(({ note }) => !scope || note.cluster === scope);
      const total = scope && !scope.id ? found.length : Math.max(found.length, answer?.total || 0);
      const count = total > found.length ? t.foundSome(total, found.length) : t.found(total);
      return { found, text: known.length < results.length ? count + ". " + t.newNotes : found.length ? count : "" };
    }

    function runSearch() {
      const terms = termsNow();
      clearTimeout(flight);
      connection?.cancelSearch();
      if (!terms.length) return showMatches(scope ? scope.notes.slice().reverse().map(note => ({ note })) : [], scope ? t.inScope(scope.notes.length) : "");
      if (connection) return askServer(terms);
      const found = localMatches(terms);
      showMatches(found, found.length ? t.found(found.length) : "");
    }

    async function askServer(terms) {
      // The old results stay in view, but Enter must not open one of them.
      say(t.searching);
      setActive(-1, false);
      markActive(false);
      try {
        const answer = await connection.search(query.value, { project: scope?.id, onSlow: () => say(t.searchSlow) });
        if (!answer) return;
        const { found, text } = matchesFrom(answer);
        showMatches(found, text);
      } catch ({ reason }) {
        app.reportProblem(reason);
        showMatches(localMatches(terms), t.searchLocal);
      }
    }

    function say(text) {
      message = text;
      byId("status").textContent = text;
    }

    // Lights the matching stars and lists them.
    function showMatches(found, text) {
      const typed = termsNow().length > 0;
      const lit = new Set(found.map(({ note }) => note));
      matches = found;
      message = text || t.none(query.value.trim());
      Object.assign(state, { typed, searching: typed || Boolean(scope), hits: found.length });
      for (const note of model.notes) note.hit = !state.searching || lit.has(note);
      shown = PAGE;
      setActive(typed && found.length ? 0 : -1, false);
      render();
      list.scrollTop = 0;
      app.relight();
    }

    function optionsNow(typed) {
      if (!typed && !scope) return model.clusters.map(cluster => ({ cluster }));
      const rows = matches.slice(0, shown).map(match => ({ match }));
      return matches.length > shown ? [...rows, { more: matches.length - shown }] : rows;
    }

    function noteRow(item, { note, excerpt, highlights }, terms) {
      const part = (className, text) => marked(el("span", className), text, highlightsIn(text, terms));
      const meta = [note.cluster.name, t.types[note.type], app.showDate(note.date)].join(" · ");
      item.append(glyph(note.type, note.cluster.color), part("", note.title), part("meta", meta));
      // Show where the word is when neither line above has it.
      if (!terms.length || item.querySelector("mark")) return;
      if (typeof excerpt === "string") item.append(marked(el("span", "excerpt"), excerpt, Array.isArray(highlights) ? highlights : []));
      else item.append(part("excerpt", excerptOf(note, terms) || t.tags + ": " + note.tags.join(", ")));
    }

    function row(option, i, terms) {
      const item = el("li", "option");
      item.id = "option-" + i;
      item.setAttribute("role", "option");
      const { cluster } = option;
      if (option.match) noteRow(item, option.match, terms);
      else if (cluster) {
        item.append(glyph("session", cluster.color), el("span", "", cluster.name), el("span", "meta", t.inScope(cluster.notes.length)));
        item.addEventListener("pointerenter", () => point(cluster));
        item.addEventListener("pointerleave", () => point(null));
      } else item.append(el("span"), el("span", "", t.more(option.more)));
      item.addEventListener("click", () => choose(i));
      return item;
    }

    function point(cluster) {
      if (state.pointed === cluster) return;
      state.pointed = cluster;
      app.relight();
    }

    function showScope() {
      const button = byId("scope");
      button.hidden = !scope;
      if (!scope) return;
      button.textContent = scope.name + " ×";
      button.setAttribute("aria-label", t.leaveScope(scope.name));
    }

    function render() {
      const terms = termsNow();
      const typed = terms.length > 0;
      const open = model.notes.length > 0 && !dismissed && (document.activeElement === query || typed || Boolean(scope));
      drop.hidden = !open;
      query.setAttribute("aria-expanded", String(open));
      byId("clear").hidden = !query.value;
      byId("slash").hidden = byId("count").hidden = Boolean(query.value || scope);
      showScope();
      // Rows about to be replaced can no longer report that the pointer has left them.
      point(null);
      if (!open) setActive(-1, false);
      options = optionsNow(typed);
      byId("status").textContent = typed || scope ? message : t.browse;
      list.replaceChildren(...options.map((option, i) => row(option, i, terms)));
      list.hidden = !options.length;
      markActive(false);
      makeRoom(open);
    }

    // The list grows and shrinks with the results; keep the view clear of it.
    function makeRoom(open) {
      const room = open ? Math.round(byId("finder").getBoundingClientRect().height) : 0;
      if (room === dropRoom) return;
      dropRoom = room;
      camera.refit();
    }

    function markActive(scroll) {
      [...list.children].forEach((item, i) => item.setAttribute("aria-selected", String(i === activeIndex)));
      const item = list.children[activeIndex];
      if (item) query.setAttribute("aria-activedescendant", item.id);
      else query.removeAttribute("aria-activedescendant");
      if (item && scroll) item.scrollIntoView({ block: "nearest" });
    }

    // `move` means the user went there, so the view follows.
    function setActive(index, move) {
      activeIndex = index;
      const option = options[index];
      state.active = move ? option?.match?.note || null : index === 0 ? matches[0]?.note || null : null;
      state.listed = move ? option?.cluster || null : null;
      if (!move) return;
      clearTimeout(flight);
      markActive(true);
      if (option?.match) app.hurry([option.match.note]);
      if (option?.match) flight = setTimeout(() => camera.flyToNote(option.match.note), view.calm ? 0 : FLY_DELAY_MS);
      app.relight();
    }

    function choose(index) {
      const option = options[index];
      if (!option) return;
      if (option.match) {
        setActive(index, true);
        clearTimeout(flight);
        app.openNote(option.match.note);
      } else if (option.cluster) {
        scope = option.cluster;
        query.value = "";
        runSearch();
        query.focus();
        camera.flyToCluster(scope);
      } else {
        shown += PAGE;
        render();
        markActive(true);
      }
    }

    function leaveScope() {
      scope = null;
      runSearch();
      camera.goHome();
    }

    function clear() {
      if (!query.value && scope) return leaveScope();
      query.value = "";
      runSearch();
    }

    query.addEventListener("focus", () => {
      dismissed = false;
      // On a phone the sheet would cover the list.
      if (view.compact) app.closeNote();
      render();
      app.relight();
    });
    query.addEventListener("blur", () => {
      render();
      app.relight();
    });
    query.addEventListener("input", () => {
      dismissed = false;
      runSearch();
      // Matches flare all over the galaxy, so show it whole.
      if (termsNow().length && !scope) camera.goHome();
    });
    query.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!options.length) return;
        const down = event.key === "ArrowDown";
        const next = activeIndex < 0 ? (down ? 0 : options.length - 1) : (activeIndex + (down ? 1 : -1) + options.length) % options.length;
        setActive(next, true);
      } else if (event.key === "Enter") {
        event.preventDefault();
        choose(activeIndex);
      } else if (event.key === "Backspace" && !query.value && scope) leaveScope();
    });
    // Keep the caret in the box while the list is used with a mouse.
    drop.addEventListener("mousedown", event => event.preventDefault());
    byId("clear").addEventListener("click", () => {
      clear();
      query.focus();
    });
    byId("scope").addEventListener("click", () => {
      leaveScope();
      query.focus();
    });

    // The notes have changed. A list in use stays as it is until the next search.
    function refresh(added) {
      for (const note of added) note.hit = !state.searching;
      if (scope && !model.clusters.includes(scope)) {
        scope = null;
        runSearch();
      } else if (activeIndex < 0) render();
    }

    return {
      render, refresh,
      // One step back: the words, then the project, then the box itself.
      escape() {
        if (query.value || scope) clear();
        else if (document.activeElement === query) byId("sky").focus({ preventScroll: true });
      },
      focus() {
        query.focus();
        query.select();
      },
      get scope() {
        return scope;
      },
    };
  }

  Brain.finder = { create };
})(globalThis.Brain ??= {});
