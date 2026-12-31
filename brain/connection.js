// Talks to the local server. Everything it needs from the browser is passed in, so it can be tested without one.
(Brain => {
  "use strict";

  const TOKEN_KEY = "audra-brain-token";
  const SLOW_MS = 3000;
  const ANSWER_MS = 20000;
  // Building the graph of a large brain can take a while.
  const GRAPH_MS = 120000;
  const PING_MS = 60000;
  const SEARCH_DELAY_MS = 160;
  const MAX_QUERY_CHARS = 500;
  // The server lets a request for events wait up to 25 seconds.
  const EVENTS_MS = 40000;
  const GAP_MS = 250;
  const RETRY_MS = 1000;
  const MAX_RETRY_MS = 30000;
  const NO_ROUTE = [404, 405, 501];
  // Not a real code: it plays the demonstration, and only on a page without a brain server.
  const DEMO = "demo";

  // reason: "expired", "stopped", "slow", "missing" or "failed".
  const problem = (reason, status) => Object.assign(new Error(reason), { reason, status });
  const reasonFor = status => (status === 401 ? "expired" : status === 404 ? "missing" : "failed");

  function create({ fetch, location, history, storage, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let token = "";
    let currentSearch = null;
    // The latest event the page knows. Undefined when the server didn't say; null when it has no events at all.
    let last;

    // Storage can be switched off; then the token lasts until the page is reloaded.
    function remember(value) {
      token = value;
      try {
        if (value) storage().setItem(TOKEN_KEY, value);
        else storage().removeItem(TOKEN_KEY);
      } catch {}
    }
    function recall() {
      try {
        token = storage().getItem(TOKEN_KEY) || "";
      } catch {}
    }

    // Keeps the code out of the address bar and the history.
    function takeCode() {
      const code = location.hash.slice(1);
      if (code && code !== DEMO) history.replaceState(null, "", location.pathname + location.search);
      return code;
    }

    async function request(path, { body, limit = ANSWER_MS, cancel = new AbortController(), onSlow = () => {} } = {}) {
      let late = false;
      const slowTimer = setTimer(onSlow, SLOW_MS);
      const endTimer = setTimer(() => {
        late = true;
        cancel.abort();
      }, limit);
      const headers = token ? { Authorization: "Bearer " + token } : {};
      try {
        const answer = await fetch(path, { method: body ? "POST" : "GET", headers, body, signal: cancel.signal, cache: "no-store" });
        if (!answer.ok) throw problem(reasonFor(answer.status), answer.status);
        return await answer.json();
      } catch (error) {
        if (error.reason) throw error;
        if (error.name === "SyntaxError") throw problem("failed", 200);
        throw problem(late ? "slow" : "stopped");
      } finally {
        clearTimer(slowTimer);
        clearTimer(endTimer);
      }
    }

    // Any other server has no such route, or answers it with a page.
    async function isBrainServer(options) {
      try {
        return typeof (await request("/api/ping", options))?.version === "string";
      } catch (error) {
        if (error.reason === "expired") return true;
        if (NO_ROUTE.includes(error.status) || error.status === 200) return false;
        throw error;
      }
    }

    async function exchange(code, options) {
      try {
        remember((await request("/api/session", { ...options, body: JSON.stringify({ code }) })).token);
      } catch (error) {
        // An old code does no harm in a tab that already has a token.
        if (error.reason !== "expired" || !token) throw error;
      }
    }

    // Asked before the graph is loaded, so nothing is missed in between.
    async function findLast(options) {
      try {
        const answer = await request("/api/events", options);
        last = Number.isInteger(answer?.last) ? answer.last : null;
      } catch (error) {
        if (error.reason === "expired") throw error;
        last = NO_ROUTE.includes(error.status) ? null : undefined;
      }
    }

    const graph = options => request("/api/graph", { limit: GRAPH_MS, ...options });

    // Resolves to { graph }, { sample: true } or { reason }. With sample data, `demo` asks for the demonstration.
    async function connect({ onSlow } = {}) {
      const code = takeCode();
      const sample = code === DEMO ? { sample: true, demo: true } : { sample: true };
      if (location.protocol === "file:") return sample;
      recall();
      try {
        if (!await isBrainServer({ onSlow })) return sample;
        if (code) await exchange(code, { onSlow });
        if (!token) return { reason: "expired" };
        await findLast({ onSlow });
        return { graph: await graph({ onSlow }) };
      } catch ({ reason }) {
        if (reason === "expired") remember("");
        return { reason: reason === "missing" ? "failed" : reason };
      }
    }

    // Waits for a pause in typing. Resolves to null when a newer search has replaced this one.
    async function search(query, { project, onSlow = () => {} } = {}) {
      cancelSearch();
      const cancel = currentSearch = new AbortController();
      const isStale = () => cancel !== currentSearch;
      await new Promise(resolve => setTimer(resolve, SEARCH_DELAY_MS));
      if (isStale()) return null;
      const params = new URLSearchParams({ q: query.trim().slice(0, MAX_QUERY_CHARS) });
      if (project) params.set("project", project);
      try {
        const answer = await request("/api/search?" + params, { cancel, onSlow });
        return isStale() ? null : answer;
      } catch (error) {
        if (isStale()) return null;
        throw error;
      }
    }
    function cancelSearch() {
      currentSearch?.abort();
      currentSearch = null;
    }

    const note = id => request("/api/note?" + new URLSearchParams({ id }));

    // Keeps the server alive while the page is visible. onState gets null, or the reason it can't be reached.
    function watch(page, onState) {
      let timer = setTimer(ping, PING_MS);
      async function ping() {
        clearTimer(timer);
        if (page.hidden) return;
        timer = setTimer(ping, PING_MS);
        try {
          await request("/api/ping");
          onState(null);
        } catch ({ reason }) {
          onState(reason === "missing" ? "stopped" : reason);
        }
      }
      page.addEventListener("visibilitychange", ping);
    }

    // Waits for events while the page is visible. onEvents gets each batch in order; onReset means some were missed.
    // When either rejects, the same batch comes again after a pause.
    async function follow(page, { onEvents, onReset }) {
      let waiting = null;
      let wake = () => {};
      let delay = RETRY_MS;
      // Ends early when the page is shown again; without a time only then.
      const pause = ms => new Promise(resolve => {
        wake = resolve;
        if (ms) setTimer(resolve, ms);
      });
      page.addEventListener("visibilitychange", () => (page.hidden ? waiting?.abort() : wake()));
      while (last !== null) {
        if (page.hidden) {
          await pause();
          continue;
        }
        const cancel = waiting = new AbortController();
        try {
          const answer = await request("/api/events" + (last === undefined ? "" : "?after=" + last), { cancel, limit: EVENTS_MS });
          // An answer to a page that has just been hidden is asked for again later.
          if (cancel.signal.aborted) continue;
          if (!Number.isInteger(answer?.last)) return;
          const events = Array.isArray(answer.events) ? answer.events : [];
          if (answer.reset || last === undefined) await onReset();
          else if (events.length) await onEvents(events);
          last = answer.last;
          delay = RETRY_MS;
          if (!events.length) await pause(GAP_MS);
        } catch (error) {
          if (NO_ROUTE.includes(error.status) || error.reason === "expired") return;
          // Given up because the page was hidden, not because of the server.
          if (cancel.signal.aborted && error.reason === "stopped") continue;
          await pause(delay);
          delay = Math.min(delay * 2, MAX_RETRY_MS);
        }
      }
    }

    return { connect, graph, search, cancelSearch, note, watch, follow };
  }

  Brain.connection = { create };
})(globalThis.Brain ??= {});
