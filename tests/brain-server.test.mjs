import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { askServer, pageUrl, startServer } from "../scripts/brain/server.mjs";
import { fixture } from "./helpers.mjs";

const MINUTE = 60_000;
const GRAPH = { projects: [], notes: [{ id: "card_000000000001", title: "Şifre", project: null, date: null }], links: [] };
const API = [
  ["GET", "/api/graph"], ["GET", "/api/note?id=x"], ["GET", "/api/search?q=x"],
  ["GET", "/api/events"], ["POST", "/api/event"], ["GET", "/api/watching"],
  ["GET", "/api/ping"], ["POST", "/api/code"], ["POST", "/api/stop"],
];

// Time only moves when a test says so.
function fakeClock() {
  let time = 1_000_000;
  const timers = new Set();
  return {
    timers,
    now: () => time,
    setTimer(run, ms) {
      const timer = { run, at: time + ms };
      timers.add(timer);
      return timer;
    },
    clearTimer: timer => timers.delete(timer),
    advance(ms) {
      time += ms;
      for (const timer of [...timers]) {
        if (timer.at <= time && timers.delete(timer)) timer.run();
      }
    },
  };
}

function send(port, method, url, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers, agent: false }, async res => {
      try {
        let text = "";
        res.setEncoding("utf8");
        for await (const chunk of res) text += chunk;
        const isJson = res.headers["content-type"]?.startsWith("application/json");
        resolve({ status: res.statusCode, headers: res.headers, text, json: isJson ? JSON.parse(text) : undefined });
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function start(t, { data = {}, ...options } = {}) {
  const clock = fakeClock();
  const errors = [];
  const server = await startServer({
    data: { revision: () => "1", graph: () => GRAPH, note: () => null, search: () => ({ results: [] }), ...data },
    version: "1.2.3", now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    onError: error => errors.push(error), ...options,
  });
  t.after(() => server.stop());
  const { port, token } = server;
  const call = (method, url, request) => send(port, method, url, request);
  const authorized = { Authorization: "Bearer " + token };
  return {
    server, clock, errors, call,
    get: (url, headers) => call("GET", url, { headers: { ...authorized, ...headers } }),
    post: url => call("POST", url, { headers: authorized }),
    exchange: code => call("POST", "/api/session", { body: JSON.stringify({ code }) }),
  };
}

function deferred() {
  const result = {};
  result.promise = new Promise((resolve, reject) => Object.assign(result, { resolve, reject }));
  return result;
}

test("the page needs no token and every answer has the safety headers", async t => {
  const { call, get } = await start(t);
  const home = await call("GET", "/");
  assert.equal(home.status, 200);
  assert.equal(home.headers["content-type"], "text/html; charset=utf-8");
  assert.match(home.text, /<!doctype html>/i);
  assert.equal((await call("GET", "/galaxy.js?v=1")).headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal((await call("GET", "/galaxy.css")).headers["content-type"], "text/css; charset=utf-8");

  const refused = await call("GET", "/", { headers: { Host: "localhost" } });
  for (const { headers } of [home, await get("/api/graph"), await call("GET", "/api/graph"), await call("GET", "/no"), refused]) {
    assert.equal(headers["cache-control"], "no-store");
    assert.equal(headers["x-content-type-options"], "nosniff");
    assert.equal(headers["referrer-policy"], "no-referrer");
    assert.equal(headers["cross-origin-resource-policy"], "same-origin");
    assert.equal(headers["content-security-policy"],
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
      "base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    assert.equal(headers["access-control-allow-origin"], undefined);
    assert.equal(headers["set-cookie"], undefined);
  }
});

test("only page files directly in the folder are served", async t => {
  const { dir } = fixture(t);
  const pageDir = path.join(dir, "page folder");
  fs.mkdirSync(path.join(pageDir, "sub"), { recursive: true });
  fs.mkdirSync(path.join(pageDir, "folder.js"));
  for (const file of ["index.html", "icon.svg", "notes.json", ".env", "sub/inner.js", "../outside.js"]) {
    fs.writeFileSync(path.join(pageDir, file), "content of " + file);
  }
  const { call } = await start(t, { pageDir });
  assert.equal((await call("GET", "/")).text, "content of index.html");
  assert.equal((await call("GET", "/icon.svg")).headers["content-type"], "image/svg+xml");

  fs.writeFileSync(path.join(pageDir, "late.js"), "added after the start");
  for (const url of [
    "/notes.json", "/.env", "/folder.js", "/sub/inner.js", "/late.js", "/../outside.js", "/sub/../index.html",
    "/%2e%2e/outside.js", "/..%2foutside.js", "/..\\outside.js", "//index.html", "/index.html/", "/index.html%00",
    "/__proto__", "http://127.0.0.1/index.html",
  ]) assert.equal((await call("GET", url)).status, 404, url);
});

test("links in the page folder are not followed", async t => {
  const { dir } = fixture(t);
  const pageDir = path.join(dir, "page");
  fs.mkdirSync(pageDir);
  fs.writeFileSync(path.join(dir, "secret.js"), "outside");
  try {
    fs.symlinkSync(path.join(dir, "secret.js"), path.join(pageDir, "link.js"));
  } catch {
    return t.skip("this account can't create links");
  }
  const { call } = await start(t, { pageDir });
  assert.equal((await call("GET", "/link.js")).status, 404);
});

test("a wrong host or origin is refused, even with the token or for page files", async t => {
  const { server, get, call } = await start(t);
  const own = `127.0.0.1:${server.port}`;
  for (const Host of ["127.0.0.1", "127.0.0.1:1", `localhost:${server.port}`, `example.com:${server.port}`, own + ".example.com"]) {
    assert.equal((await get("/api/graph", { Host })).status, 403, Host);
    assert.equal((await call("GET", "/", { headers: { Host } })).status, 403, Host);
  }
  for (const Origin of ["null", "http://example.com", "https://" + own, "http://127.0.0.1:1", `http://localhost:${server.port}`]) {
    assert.equal((await get("/api/graph", { Origin })).status, 403, Origin);
  }
  assert.equal((await get("/api/graph", { Origin: "http://" + own })).status, 200);
});

test("each route accepts only its own method", async t => {
  const { server, call } = await start(t);
  const headers = { Authorization: "Bearer " + server.token };
  for (const [allowed, url] of [...API, ["GET", "/"], ["POST", "/api/session"]]) {
    for (const method of ["GET", "POST", "PUT", "OPTIONS"].filter(name => name !== allowed)) {
      const answer = await call(method, url, { headers });
      assert.equal(answer.status, 405, method + " " + url);
      assert.equal(answer.headers.allow, allowed);
    }
  }
});

test("data and commands need the exact token in the header", async t => {
  let used = 0;
  const count = () => { used++; };
  const { server, call } = await start(t, { data: { revision: count, graph: count, note: count, search: count } });
  const { token } = server;
  for (const [method, url] of API) {
    for (const Authorization of [undefined, "", token, "Bearer ", "Bearer x", `Bearer ${token}x`, "Basic " + token]) {
      const headers = Authorization === undefined ? {} : { Authorization };
      assert.equal((await call(method, url, { headers })).status, 401, `${method} ${url} ${Authorization}`);
    }
    const inUrl = url + (url.includes("?") ? "&" : "?") + "token=" + token;
    assert.equal((await call(method, inUrl, { headers: { Cookie: "token=" + token } })).status, 401);
  }
  assert.equal(used, 0);
});

test("a code gives the token once", async t => {
  const { server, post, exchange } = await start(t);
  const { code } = (await post("/api/code")).json;
  const other = (await post("/api/code")).json.code;
  assert.notEqual(code, other);
  assert.ok(!code.includes(server.token));

  assert.equal((await exchange(code + "x")).status, 401);
  const first = await exchange(code);
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { token: server.token });
  assert.equal((await exchange(code)).status, 401);
  assert.equal((await exchange(other)).status, 200, "using one code leaves the other valid");
});

test("the caller learns which code was used, and a failure there doesn't matter", async t => {
  const used = [];
  const { post, exchange, errors } = await start(t, { onCodeUsed(code) {
    used.push(code);
    throw new Error("file in use");
  } });
  const { code } = (await post("/api/code")).json;
  await exchange(code + "x");
  assert.deepEqual(used, []);
  assert.equal((await exchange(code)).status, 200);
  assert.deepEqual(used, [code]);
  assert.equal(errors.length, 1);
});

test("a code expires after 60 seconds", async t => {
  const { clock, post, exchange } = await start(t);
  const early = (await post("/api/code")).json.code;
  const late = (await post("/api/code")).json.code;
  clock.advance(MINUTE - 1);
  assert.equal((await exchange(early)).status, 200);
  clock.advance(1);
  assert.equal((await exchange(late)).status, 401);
});

test("a malformed or oversized code request is refused", async t => {
  const { call, exchange } = await start(t);
  for (const body of [undefined, "", "{", "\uFEFF"]) {
    assert.equal((await call("POST", "/api/session", { body })).status, 400, String(body));
  }
  for (const body of ["null", "[]", "{}", '"text"']) {
    assert.equal((await call("POST", "/api/session", { body })).status, 401, body);
  }
  for (const code of [null, 1, "", ["x"]]) assert.equal((await exchange(code)).status, 401);
  assert.equal((await exchange("x".repeat(100_000))).status, 413);
});

test("the graph is rebuilt only when the revision changes", async t => {
  let revision = "1";
  let built = 0;
  const { get } = await start(t, { data: { revision: async () => revision, graph: async () => ({ ...GRAPH, built: ++built }) } });
  assert.deepEqual((await get("/api/graph")).json, { ...GRAPH, built: 1 });
  assert.equal((await get("/api/graph")).json.built, 1);
  revision = "2";
  assert.equal((await get("/api/graph")).json.built, 2);
});

test("a failed graph is not remembered and reveals no details", async t => {
  let broken = true;
  const secretPath = "D:/private/index";
  const { get, errors } = await start(t, { data: { graph() {
    if (broken) throw new Error("cannot read " + secretPath);
    return GRAPH;
  } } });
  const failed = await get("/api/graph");
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.json, { error: "internal error" });
  assert.ok(errors[0].message.includes(secretPath));
  broken = false;
  assert.deepEqual((await get("/api/graph")).json, GRAPH);
});

test("a note is returned in full, and an unknown one is 404", async t => {
  const note = { id: "lesson_0123456789ab", text: "ğ".repeat(10_000) };
  const { get } = await start(t, { data: { note: async id => (id === note.id ? note : undefined) } });
  assert.deepEqual((await get("/api/note?id=" + note.id)).json, note);
  assert.equal((await get("/api/note?id=lesson_none")).status, 404);
  assert.equal((await get("/api/note")).status, 400);
  assert.equal((await get("/api/note?id=" + "x".repeat(501))).status, 400);
});

test("search passes on the query and filters", async t => {
  const calls = [];
  const { get } = await start(t, { data: { async search(...args) {
    calls.push(args);
    return { query: args[0], total: 0, warnings: [], results: [] };
  } } });
  const answer = await get("/api/search?q=" + encodeURIComponent("şifre & kart") + "&project=demo&type=card");
  assert.deepEqual(answer.json, { query: "şifre & kart", total: 0, warnings: [], results: [] });
  await get("/api/search?q=a+b&project=&other=1");
  assert.deepEqual(calls, [
    ["şifre & kart", { project: "demo", type: "card" }],
    ["a b", { project: undefined, type: undefined }],
  ]);
  for (const query of ["", "?q=", "?q=%20", "?q=" + "x".repeat(501), "?q=x&project=" + "x".repeat(501)]) {
    assert.equal((await get("/api/search" + query)).status, 400, query.slice(0, 20));
  }
  assert.equal(calls.length, 2);
});

const ID = "lesson_0123456789ab";
const SHOW = { kind: "show", id: ID };
const sendEvent = ({ server, call }, event) =>
  call("POST", "/api/event", { headers: { Authorization: "Bearer " + server.token }, body: JSON.stringify(event) });

/** Waits until this many requests are held back. Each has its own timer besides the one for idling. */
async function untilWaiting(clock, count) {
  while (clock.timers.size < count + 1) await new Promise(setImmediate);
}

test("events come at once if there are newer ones and otherwise as soon as one is added", async t => {
  const page = await start(t);
  const { clock, get } = page;
  assert.deepEqual((await get("/api/events")).json, { last: 0, events: [] });
  const search = { kind: "search", query: "şifre", results: [ID, "memory_0123456789ab-2", "document_0123456789ab"], total: 7 };
  const grow = { kind: "grow", project: null, added: [ID], total: 1 };
  assert.deepEqual((await sendEvent(page, search)).json, { added: true });
  assert.deepEqual((await get("/api/events")).json, { last: 1, events: [] });
  assert.deepEqual((await get("/api/events?after=0")).json, { last: 1, events: [{ seq: 1, ...search }] });

  const waiting = [get("/api/events?after=1"), get("/api/events?after=1")];
  await untilWaiting(clock, 2);
  await sendEvent(page, grow);
  for (const answer of await Promise.all(waiting)) assert.deepEqual(answer.json, { last: 2, events: [{ seq: 2, ...grow }] });

  const quiet = get("/api/events?after=2");
  await untilWaiting(clock, 1);
  clock.advance(25_000);
  assert.deepEqual((await quiet).json, { last: 2, events: [] });
});

test("a page that missed too much or knows another server is told to start over", async t => {
  const page = await start(t);
  const { get } = page;
  assert.deepEqual((await get("/api/events?after=1")).json, { last: 0, events: [], reset: true });
  for (let i = 0; i < 101; i++) await sendEvent(page, SHOW);
  assert.deepEqual((await get("/api/events?after=0")).json, { last: 101, events: [], reset: true });
  assert.equal((await get("/api/events?after=1")).json.events.length, 100);
  for (const after of ["-1", "x", "1.5", "1e3", "9".repeat(16)]) {
    assert.equal((await get("/api/events?after=" + after)).status, 400, after);
  }
});

test("only complete events of a known kind are taken", async t => {
  const page = await start(t);
  const search = { kind: "search", query: "x", results: [], total: 0 };
  const grow = { kind: "grow", project: "demo", added: [], total: 0 };
  for (const event of [null, [], "show", {}, { kind: "toString" }, { kind: ["show"], id: ID }, { kind: "show" },
    { ...SHOW, id: "lesson_x" }, { ...SHOW, id: ID + "\n" }, { ...SHOW, id: "note_0123456789ab" }, { ...SHOW, seq: 9 },
    { ...search, query: " " }, { ...search, query: "x".repeat(501) }, { ...search, results: Array(21).fill(ID) },
    { ...search, results: [1] }, { ...search, results: ID }, { ...search, total: -1 }, { ...search, total: "1" },
    { ...grow, project: "" }, { ...grow, project: "x".repeat(201) }, { ...grow, project: undefined },
    { ...grow, added: Array(501).fill(ID) }, { ...grow, total: 0.5 }]) {
    assert.equal((await sendEvent(page, event)).status, 400, JSON.stringify(event)?.slice(0, 80));
  }
  assert.equal((await sendEvent(page, { ...search, query: "x".repeat(40_000) })).status, 413);
  assert.equal((await page.get("/api/events")).json.last, 0);
  assert.equal((await sendEvent(page, { ...grow, added: Array(500).fill(ID + "-12345") })).status, 200);
});

test("the query of an event loses its secrets and is cut", async t => {
  const page = await start(t);
  const secret = "ghp_" + "a1B2".repeat(9);
  await sendEvent(page, { kind: "search", query: secret + " " + "x".repeat(300), results: [], total: 0 });
  const [{ query }] = (await page.get("/api/events?after=0")).json.events;
  assert.equal(query.length, 200);
  assert.ok(!query.includes(secret.slice(0, 12)));
});

test("waiting requests are limited, leave with their page and don't hold up a stop", async t => {
  const page = await start(t);
  const { server, clock, get } = page;
  const waiting = Array.from({ length: 20 }, () => get("/api/events?after=0"));
  await untilWaiting(clock, 20);
  assert.equal((await get("/api/events?after=0")).status, 503);
  const stopped = server.stop();
  for (const answer of await Promise.all(waiting)) assert.deepEqual(answer.json, { last: 0, events: [] });
  await stopped;
  assert.equal(clock.timers.size, 0);
});

test("a page counts as watching for 40 seconds after its last request", async t => {
  const page = await start(t);
  const { server, clock, get } = page;
  const watching = async () => (await askServer(server, "watching")).watching;
  assert.equal(await watching(), false);
  await askServer(server, "event", { body: SHOW });
  assert.equal(await watching(), false, "commands don't count");
  await get("/api/events");
  clock.advance(39_999);
  assert.equal(await watching(), true);
  clock.advance(1);
  assert.equal(await watching(), false);

  const req = http.get({ host: "127.0.0.1", port: server.port, path: "/api/events?after=1", agent: false,
    headers: { Authorization: "Bearer " + server.token } });
  req.on("error", () => {});
  await untilWaiting(clock, 1);
  assert.equal(await watching(), true);
  req.destroy();
  while (clock.timers.size > 1) await new Promise(setImmediate);
  clock.advance(40_000);
  assert.equal(await watching(), false);
});

test("the server stops after 15 minutes without an authorized request", async t => {
  const { server, clock, get, call, post, exchange } = await start(t);
  clock.advance(15 * MINUTE - 1);
  assert.deepEqual((await get("/api/ping")).json, { version: "1.2.3" });

  clock.advance(14 * MINUTE + 30_000);
  const { code } = (await post("/api/code")).json;
  clock.advance(MINUTE - 1);
  assert.equal((await exchange(code)).status, 200, "opening the page counts as activity");

  clock.advance(15 * MINUTE - 1);
  assert.equal((await call("GET", "/")).status, 200);
  assert.equal((await call("GET", "/api/ping")).status, 401);
  assert.equal((await exchange(code)).status, 401);
  clock.advance(1);
  await server.closed;
  assert.equal(await askServer(server, "ping"), null);
  assert.equal(clock.timers.size, 0);
});

test("stopping lets a running answer finish", async t => {
  const asked = deferred();
  const result = deferred();
  const { server, get } = await start(t, { data: { search() {
    asked.resolve();
    return result.promise;
  } } });
  const answer = get("/api/search?q=x");
  await asked.promise;
  const stopped = server.stop();
  assert.equal(server.stop(), stopped, "a second stop is harmless");
  result.resolve({ results: ["done"] });
  assert.deepEqual((await answer).json, { results: ["done"] });
  await stopped;
});

test("a stuck answer can't keep the server alive", async t => {
  const asked = deferred();
  const { server, clock, get } = await start(t, { data: { search() {
    asked.resolve();
    return new Promise(() => {});
  } } });
  const failed = assert.rejects(get("/api/search?q=x"));
  await asked.promise;
  server.stop();
  clock.advance(MINUTE);
  await server.closed;
  await failed;
});

test("a second start reuses the running server through its port and token", async t => {
  const { server, exchange } = await start(t);
  const saved = JSON.parse(JSON.stringify({ port: server.port, token: server.token }));
  assert.deepEqual(await askServer(saved, "ping"), { version: "1.2.3" });
  const { code } = await askServer(saved, "code");
  const url = new URL(pageUrl(saved.port, code));
  assert.equal(url.origin, `http://127.0.0.1:${server.port}`);
  assert.equal((await exchange(url.hash.slice(1))).status, 200);
});

test("another version can be seen, stopped and replaced", async t => {
  const { server: old } = await start(t, { version: "1.0.0" });
  assert.equal((await askServer(old, "ping")).version, "1.0.0");
  assert.deepEqual(await askServer(old, "stop"), { stopped: true });
  await old.closed;
  assert.equal(await askServer(old, "ping"), null);

  const { server } = await start(t, { version: "2.0.0" });
  assert.notEqual(server.token, old.token);
  assert.equal((await askServer(server, "ping")).version, "2.0.0");
  assert.equal(await askServer({ port: server.port, token: old.token }, "ping"), null);
});

test("a silent port is busy, while something else on it counts as no answer", async t => {
  const sockets = [];
  async function listen(server) {
    server.on("connection", socket => sockets.push(socket));
    t.after(() => {
      for (const socket of sockets) socket.destroy();
      server.close();
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    return { port: server.address().port, token: "old" };
  }
  const silent = await listen(net.createServer(socket => socket.on("error", () => {})));
  await assert.rejects(askServer(silent, "ping", { timeoutMs: 20 }), { code: "SERVER_BUSY" });
  const halfway = await listen(http.createServer((req, res) => res.write("{")));
  await assert.rejects(askServer(halfway, "ping", { timeoutMs: 200 }), { code: "SERVER_BUSY" });
  const other = await listen(http.createServer((req, res) => res.end("<p>hello</p>")));
  assert.equal(await askServer(other, "ping"), null);
});
