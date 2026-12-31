import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { pageUrl, startServer } from "../scripts/brain/server.mjs";
import { root } from "./helpers.mjs";

const PAGE = path.join(root, "brain");
const html = fs.readFileSync(path.join(PAGE, "index.html"), "utf8");
const SCRIPTS = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(match => match[1]);
const compiled = new Map([...SCRIPTS, "sample-data.js"].map(file => [file, new vm.Script(fs.readFileSync(path.join(PAGE, file), "utf8"), { filename: file })]));

// Loads the scripts as a browser would, without the one that starts the page.
function loadParts(files = SCRIPTS.filter(file => file !== "galaxy.js"), globals = {}) {
  const context = vm.createContext({ AbortController, URLSearchParams, setTimeout, clearTimeout, ...globals });
  for (const file of files) compiled.get(file).runInContext(context);
  return context.Brain;
}
const Brain = loadParts();
const t = Brain.strings.STRINGS.en;
// Objects of another context have other prototypes, which strict equality would notice.
const plain = value => JSON.parse(JSON.stringify(value));

const day = i => new Date(Date.UTC(2026, 0, 1 + i % 300)).toISOString().slice(0, 10);
function graph(counts, loose = 0) {
  const projects = counts.map((_, i) => ({ id: "p" + i, name: "Project " + i }));
  const owners = [...counts.flatMap((count, i) => Array(count).fill("p" + i)), ...Array(loose).fill(null)];
  const notes = owners.map((project, i) => ({
    id: "n" + i, type: Brain.model.TYPES[i % 4], project, title: "Note " + i, text: "Text", source: "a.md", date: i % 5 ? day(i) : null, tags: ["one"],
  }));
  return { projects, notes, links: notes.slice(1).map((note, i) => ({ from: notes[i].id, to: note.id, reason: "tag: one" })) };
}

// ---------------------------------------------------------------- files and texts

test("the page has no inline code or style and loads only its own files", () => {
  assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=|<script(?! src="[\w-]+\.js"><\/script>)/i);
  assert.doesNotMatch(html, /(?:src|href)="(?:[a-z]+:)?\/\//i);
  const present = fs.readdirSync(PAGE).filter(file => file.endsWith(".js"));
  assert.deepEqual([...SCRIPTS, "sample-data.js"].sort(), present.sort());
  for (const file of present) {
    const code = fs.readFileSync(path.join(PAGE, file), "utf8");
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|https?:/, file);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(PAGE, "galaxy.css"), "utf8"), /@import|url\(/);
});

test("both languages have the same texts, and the page asks only for existing ones", () => {
  const shape = value => (value && typeof value === "object" ? Object.entries(value).map(([key, inner]) => [key, shape(inner)]) : typeof value);
  assert.deepEqual(shape(Brain.strings.STRINGS.tr), shape(Brain.strings.STRINGS.en));
  for (const [, key] of html.matchAll(/data-(?:text|label|placeholder)="(\w+)"/g)) assert.equal(typeof t[key], "string", key);
  for (const [wanted, lang] of [["tr", "tr"], ["tr-TR", "tr"], ["TR", "tr"], ["en-GB", "en"], ["de", "en"], ["trv", "en"], [undefined, "en"]]) {
    assert.equal(Brain.strings.pickLanguage(wanted), lang, String(wanted));
  }
});

// ---------------------------------------------------------------- notes, search and layout

test("missing and unknown values do not break the model", () => {
  for (const data of [undefined, null, {}, { notes: null, projects: 3, links: "x" }]) {
    const model = Brain.model.build(data, t);
    assert.equal(model.notes.length, 0);
    assert.equal(model.clusters.length, 0);
  }
  const model = Brain.model.build({
    projects: [{ id: "a", name: "Alpha" }, { id: "unused", name: "Unused" }, null],
    notes: [
      { id: "1", type: "future", project: null, title: null, text: null, date: null, tags: null },
      { id: "2", type: "card", project: "a", title: "Two", text: "x", date: 20260101, tags: ["b", 3] },
      { id: "3", type: "card", project: "unlisted", title: "Three" },
      null,
    ],
    links: [{ from: "1", to: "2", reason: "reference" }, { from: "1", to: "gone" }, { from: "2", to: "2" }, null],
  }, t);
  assert.deepEqual(plain(model.clusters.map(cluster => cluster.name)), [t.loose, "Alpha", "unlisted"]);
  assert.equal(model.byId.get("1").type, "session");
  assert.equal(model.byId.get("1").title, t.untitled);
  assert.equal(model.links.length, 1);
  assert.equal(model.byId.get("2").links[0].reason, t.reference);
  assert.equal(Brain.model.find(model.notes, ["two"], t).length, 1);
});

test("the reasons of the server appear in the language of the page", () => {
  const { STRINGS, reasonText } = Brain.strings;
  assert.equal(reasonText("mentions Audra", STRINGS.tr), "Audra adı geçiyor");
  assert.equal(reasonText("tag: hız", STRINGS.tr), "Ortak etiket: hız");
  assert.equal(reasonText("something new", STRINGS.tr), "something new");
  assert.equal(reasonText(undefined, STRINGS.tr), "");
});

test("the local search folds Turkish letters, wants every word and prefers titles", () => {
  const { notes } = Brain.model.build({ notes: [
    { id: "text", title: "Other", text: "ışık ve şifre", date: day(1) },
    { id: "title", title: "ŞİFRE IŞIK", text: "", date: null },
    { id: "one", title: "Şifre", text: "" },
  ] }, t);
  const find = query => plain(Brain.model.find(notes, Brain.model.wordsOf(query), t).map(note => note.id));
  assert.deepEqual(find("isik sifre"), ["title", "text"]);
  assert.deepEqual(find("IŞI"), ["title", "text"]);
  assert.deepEqual(find("fre"), []);
  const text = "Kısa ŞİFRE yaz";
  assert.deepEqual(plain(Brain.model.highlightsIn(text, ["sif"]).map(([start, end]) => text.slice(start, end))), ["ŞİF"]);
});

test("one, five and forty projects all stand inside the disc", () => {
  const cases = [graph([1]), graph([30], 5), graph([1, 500, 3, 40, 12]), graph(Array.from({ length: 40 }, (_, i) => (i ? 1 + i % 9 : 500)), 60), graph([], 500)];
  for (const data of cases) {
    const model = Brain.model.build(data, t);
    assert.equal(model.clusters.reduce((sum, cluster) => sum + cluster.notes.length, 0), data.notes.length);
    for (const { local } of [...model.notes, ...model.clusters]) {
      assert.ok(local.every(Number.isFinite));
      assert.ok(Math.hypot(local[0], local[1]) < Brain.layout.R * 1.25);
    }
    for (const arm of model.arms) {
      arm.parts.forEach((cluster, i) => {
        assert.ok(cluster.to > cluster.from);
        if (i) assert.equal(cluster.from, arm.parts[i - 1].to);
      });
    }
    const again = Brain.model.build(data, t);
    assert.deepEqual(plain(again.notes.map(note => note.local)), plain(model.notes.map(note => note.local)), "the same notes give the same galaxy");
  }
});

// ---------------------------------------------------------------- names, camera and quality

test("names never overlap each other or the interface, and the least important ones give way", () => {
  const clusters = Array.from({ length: 40 }, (_, i) => ({
    name: "Name " + i, notes: Array(40 - i), to: (i * 7 % 40) / 40, nameWidth: 60 + i * 37 % 200, box: null,
    point: { x: 400 + Math.cos(i) * 12 * i, y: 420 + Math.sin(i) * 7 * i },
  }));
  const blocked = [{ x: 20, y: 20, w: 340, h: 46 }];
  const space = {
    area: { left: 0, right: 1440, top: 12, bottom: 856 }, blocked, height: 24, step: [18, 13], core: null,
    radiusAt: (x, y) => Math.hypot(x - 720, (y - 450) * 2) / 600,
  };
  const separate = (a, b) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h;
  for (const most of [16, 40]) {
    const boxes = [...Brain.names.arrange(clusters, { ...space, most }).values()];
    assert.ok(boxes.length > 10 && boxes.length <= most);
    boxes.forEach((box, i) => {
      for (const other of [...boxes.slice(i + 1), ...blocked]) assert.ok(separate(box, other));
      assert.ok(box.x >= 0 && box.x + box.w <= 1440 && box.y >= 12 && box.y + box.h <= 856);
    });
  }
  const few = Brain.names.arrange(clusters, { ...space, most: 4, focus: clusters[39] });
  assert.deepEqual([...few.keys()].map(cluster => cluster.name).sort(), ["Name 0", "Name 1", "Name 2", "Name 39"]);
});

test("with the real camera and model, 7 names on a narrow and a wide screen stay apart, near their arms and readable", () => {
  const parts = loadParts([...SCRIPTS.filter(file => file !== "galaxy.js"), "sample-data.js"]);
  const separate = (a, b) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h;
  const sizes = [
    { w: 375, h: 812, focal: 812 * 0.9, compact: true, height: 20, step: [9, 9], letter: 7.5, widest: 170, most: 8, share: 0.3 },
    { w: 1440, h: 900, focal: 1440 * 0.9, compact: false, height: 24, step: [18, 13], letter: 9, widest: 260, most: 16, share: 0.45 },
  ];
  for (const { w, h, focal, compact, height, step, letter, widest, most, share } of sizes) {
    const area = compact ? { left: 0, right: w, top: 60, bottom: h - 88 } : { left: 0, right: w, top: 12, bottom: h - 44 };
    const view = { w, h, focal, compact, calm: true };
    const blocked = compact ? [{ x: 16, y: 8, w: w - 32, h: 48 }, { x: 16, y: h - 88, w: w - 32, h: 72 }] : [{ x: 16, y: 16, w: 340, h: 46 }, { x: 16, y: h - 44, w: w - 32, h: 30 }];
    const camera = parts.camera.create(view, () => area, () => {});
    camera.refit();
    const model = parts.model.build(parts.sampleData, parts.strings.STRINGS.en);
    assert.equal(model.clusters.length, 7);
    for (const item of [...model.notes, ...model.clusters]) [item.x, item.z, item.y] = item.local;
    for (const cluster of model.clusters) cluster.nameWidth = Math.min(widest, Math.ceil(cluster.name.length * letter + 8));
    const spot = {};
    // The galaxy drifts, so the same screen is checked from many turns of the camera.
    for (let turn = 0; turn < 24; turn += 1) {
      if (turn) camera.rotate(52, 0);
      camera.jump();
      camera.look();
      for (const cluster of model.clusters) {
        cluster.visible = camera.project(cluster.x, cluster.y, cluster.z, cluster);
        cluster.point = { x: cluster.sx, y: cluster.sy };
        cluster.box = null;
      }
      const core = camera.project(0, 0, 0, spot) ? { x: spot.sx, y: spot.sy, reach: parts.layout.R * 0.2 * spot.scale } : null;
      const inView = model.clusters.filter(c => c.visible && c.sx > area.left && c.sx < area.right && c.sy > area.top && c.sy < area.bottom);
      const boxes = parts.names.arrange(inView, { area, blocked, focus: null, radiusAt: camera.radiusAt, core, height, step, most });
      const shown = [...boxes.entries()];
      const label = w + "x" + h + " turn " + turn;
      assert.ok(shown.length >= 5, label + ": only " + shown.length + " of 7 names");
      shown.forEach(([cluster, box], i) => {
        for (const [, other] of shown.slice(i + 1)) assert.ok(separate(box, other), label + ": " + cluster.name + " overlaps");
        for (const other of blocked) assert.ok(separate(box, other), label + ": " + cluster.name + " covers the interface");
        assert.ok(box.x >= area.left && box.x + box.w <= area.right && box.y >= area.top && box.y + box.h <= area.bottom);
        const near = { x: Math.min(Math.max(cluster.sx, box.x), box.x + box.w), y: Math.min(Math.max(cluster.sy, box.y), box.y + box.h) };
        const length = Math.hypot(near.x - cluster.sx, near.y - cluster.sy);
        assert.ok(length <= Math.max(w, h) * share, label + ": the line of " + cluster.name + " is " + Math.round(length) + " long");
      });
    }
  }
});

function createCamera(size = {}) {
  const view = { w: 1440, h: 900, focal: 1296, compact: false, calm: true, ...size };
  const camera = Brain.camera.create(view, () => ({ left: 0, right: view.w, top: 0, bottom: view.h }), () => {});
  camera.refit();
  camera.jump();
  return { view, camera };
}
const still = { drifting: false, held: false, ready: true };

test("flying to a project brings all its notes into view, and the camera then comes to rest", () => {
  const model = Brain.model.build(graph([30, 1, 200], 10), t);
  for (const size of [{}, { w: 390, h: 844, focal: 760, compact: true }]) {
    const { view, camera } = createCamera(size);
    for (const item of [...model.notes, ...model.clusters]) [item.x, item.z, item.y] = item.local;
    for (const cluster of model.clusters) {
      camera.flyToCluster(cluster);
      camera.step(0.02, still);
      camera.step(0.02, still);
      assert.equal(camera.step(0.02, still), false);
      camera.look();
      for (const note of cluster.notes) {
        assert.ok(camera.project(note.x, note.y, note.z, note));
        assert.ok(note.sx >= 0 && note.sx <= view.w && note.sy >= 0 && note.sy <= view.h);
      }
    }
  }
});

test("a resting camera gives exactly the same view, so nothing has to be redrawn", () => {
  const { view, camera } = createCamera();
  view.calm = false;
  camera.rotate(40, 10);
  for (let i = 0; i < 2000 && camera.step(0.016, still); i += 1);
  camera.look();
  const before = plain(camera.lens);
  camera.step(0.016, still);
  camera.look();
  assert.deepEqual(plain(camera.lens), before);
});

test("the quality drops only for lasting slowness and returns for a display that is slow itself", () => {
  const feed = (pacer, count, ms) => {
    for (let i = 0; i < count; i += 1) pacer.add(typeof ms === "function" ? ms(i, pacer.level) : ms);
    return pacer.level;
  };
  const create = () => Brain.pacer.create(4);
  assert.equal(feed(create(), 500, 16.7), 0);
  assert.equal(feed(create(), 500, i => (i % 10 ? 16.7 : 120)), 0, "single hiccups");
  assert.equal(feed(create(), 5000, (i, level) => 40 - level * 8), 3, "a slow computer settles on the lowest level");
  assert.equal(feed(create(), 5000, 33.3), 0, "less detail does not help a display of 30 frames a second");
  const pacer = create();
  let changes = 0;
  for (let i = 0; i < 20000; i += 1) if (pacer.add(pacer.level ? 16.7 : 30)) changes += 1;
  assert.equal(pacer.level, 1);
  assert.ok(changes <= 3, "it does not swing between two levels");
});

// ---------------------------------------------------------------- drawing

// Pretended canvases that remember what was asked of them.
function drawingBrowser() {
  const canvases = [];
  const calls = [];
  const createElement = () => {
    const canvas = { width: 300, height: 150, className: "", setAttribute() {} };
    const own = { createRadialGradient: () => ({ addColorStop() {} }) };
    const context = new Proxy(own, {
      get: (target, key) => target[key] ?? ((...args) => { calls.push({ canvas, name: key, args }); }),
    });
    canvas.getContext = () => context;
    canvases.push(canvas);
    return canvas;
  };
  const Brain = loadParts(undefined, { document: { createElement }, devicePixelRatio: 1, Path2D: class { moveTo() {} quadraticCurveTo() {} } });
  return { Brain, canvases, calls, createElement };
}

function createScene(counts) {
  const browser = drawingBrowser();
  const { Brain } = browser;
  const view = { w: 1440, h: 900, focal: 1296, compact: false, calm: true };
  const camera = Brain.camera.create(view, () => ({ left: 0, right: view.w, top: 0, bottom: view.h }), () => {});
  camera.refit();
  camera.jump();
  const model = Brain.model.build(graph(counts), Brain.strings.STRINGS.en);
  const state = { selected: null, hovered: null, active: null, focus: null, searching: false, typed: false, hits: 0 };
  const canvas = browser.createElement();
  const first = browser.canvases.length;
  const scene = Brain.scene.create({ canvas, view, camera, model, state });
  return { ...browser, scene, model, deep: browser.canvases[first] };
}

test("the first draw after a resize paints the disc again, also while the disc only drifts", () => {
  const { scene, calls, deep } = createScene([20, 5]);
  const painted = () => calls.filter(call => call.canvas === deep && call.name === "fillRect").length;
  scene.resize(0);
  scene.placeNotes();
  scene.draw({ moving: false, drifting: false, fading: false, animated: false, passed: 1 });
  assert.ok(painted() > 0);
  scene.resize(0);
  const before = painted();
  scene.draw({ moving: false, drifting: true, fading: false, animated: true, passed: 0.001 });
  assert.equal(painted(), before + 1);
});

test("small star sprites of every project and type have their own place on a shared sheet", () => {
  const { Brain } = drawingBrowser();
  const { SMALL } = Brain.sprites;
  const model = Brain.model.build(graph(Array.from({ length: 120 }, () => 4)), Brain.strings.STRINGS.en);
  const places = [];
  for (const cluster of model.clusters) for (const type of Brain.model.TYPES) places.push(Brain.sprites.small(cluster, type));
  assert.ok(places.length >= 480);
  assert.ok(new Set(places.map(place => place.sheet)).size >= 2, "more projects bring another sheet");
  assert.equal(Brain.sprites.small(model.clusters[1], "card"), Brain.sprites.small(model.clusters[1], "card"));
  places.forEach((a, i) => {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + SMALL <= a.sheet.width && a.y + SMALL <= a.sheet.height);
    for (const b of places.slice(i + 1)) {
      if (a.sheet !== b.sheet) continue;
      assert.ok(a.x + SMALL + 2 <= b.x || b.x + SMALL + 2 <= a.x || a.y + SMALL + 2 <= b.y || b.y + SMALL + 2 <= a.y);
    }
  });
});

// ---------------------------------------------------------------- connection

function memoryStorage(values = {}) {
  return { getItem: key => values[key] ?? null, setItem: (key, value) => { values[key] = value; }, removeItem: key => { delete values[key]; }, values };
}
function browserAt(url, storage = memoryStorage()) {
  const { hash, origin, pathname, protocol, search } = new URL(url);
  const location = { hash, pathname, protocol, search };
  const history = { replaceState(state, title, to) { location.hash = new URL(to, origin === "null" ? "file:///" : origin).hash; } };
  return { location, history, storage: () => storage };
}
const createConnection = options => Brain.connection.create({ fetch: () => assert.fail("no request expected"), ...options });
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
// Fires only when a test says so; the waits of requests stay silent.
function fakeTimers() {
  const timers = new Set();
  return {
    setTimer(run, ms) {
      const timer = { run, ms };
      timers.add(timer);
      return timer;
    },
    clearTimer: timer => timers.delete(timer),
    fire(ms) {
      for (const timer of [...timers]) if (timer.ms === ms && timers.delete(timer)) timer.run();
    },
  };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test("the page connects to the real server once per code and survives a reload", async t => {
  const data = graph([2]);
  const note = { ...data.notes[0], text: "full" };
  const server = await startServer({
    version: "1.0.0", onError() {},
    data: { revision: () => 1, graph: () => data, note: id => (id === note.id ? note : null), search: (query, filter) => ({ query, filter, results: [] }) },
  });
  t.after(() => server.stop());
  const origin = "http://127.0.0.1:" + server.port;
  const realFetch = (url, options) => fetch(origin + url, options);
  const { code } = await (await realFetch("/api/code", { method: "POST", headers: { Authorization: "Bearer " + server.token } })).json();

  const storage = memoryStorage();
  const browser = browserAt(pageUrl(server.port, code), storage);
  const connection = createConnection({ ...browser, fetch: realFetch });
  const connecting = connection.connect();
  assert.equal(browser.location.hash, "", "the code leaves the address at once");
  assert.deepEqual((await connecting).graph, data);
  assert.deepEqual(Object.values(storage.values), [server.token]);
  assert.equal((await connection.note(note.id)).text, "full");
  await assert.rejects(connection.note("gone"), { reason: "missing" });
  assert.deepEqual((await connection.search(" a & b ", { project: "p0" })).query, "a & b");

  const reloaded = createConnection({ ...browserAt(origin + "/", storage), fetch: realFetch });
  assert.deepEqual((await reloaded.connect()).graph, data);
  const repeated = createConnection({ ...browserAt(pageUrl(server.port, code)), fetch: realFetch });
  assert.deepEqual(plain(await repeated.connect()), { reason: "expired" });
  const bare = createConnection({ ...browserAt(origin + "/"), fetch: realFetch });
  assert.deepEqual(plain(await bare.connect()), { reason: "expired" }, "no sample data on the brain's own server");
});

test("sample data is only for pages without a brain server", async () => {
  assert.deepEqual(plain(await createConnection(browserAt("file:///brain/index.html#x")).connect()), { sample: true });
  const connect = fetch => createConnection({ ...browserAt("http://localhost/brain/"), fetch }).connect();
  assert.deepEqual(plain(await connect(async () => answer(null, 404))), { sample: true });
  const page = { ok: true, status: 200, json: async () => { throw new SyntaxError("a page"); } };
  assert.deepEqual(plain(await connect(async () => page)), { sample: true });
  assert.deepEqual(plain(await connect(async () => answer(null, 500))), { reason: "failed" });
  assert.deepEqual(plain(await connect(async () => { throw new TypeError("refused"); })), { reason: "stopped" });
});

test("a token of an earlier server is forgotten, and blocked storage is no obstacle", async () => {
  const storage = memoryStorage({ "audra-brain-token": "old" });
  const refuse = async (url, { headers }) => answer(null, headers.Authorization === "Bearer new" ? 200 : 401);
  assert.deepEqual(plain(await createConnection({ ...browserAt("http://127.0.0.1:1/", storage), fetch: refuse }).connect()), { reason: "expired" });
  assert.deepEqual(storage.values, {});

  const blocked = { ...browserAt("http://127.0.0.1:1/#code"), storage() { throw new Error("blocked"); } };
  const fetch = async (url, { headers }) => (url === "/api/session" ? answer({ token: "new" })
    : headers.Authorization === "Bearer new" ? answer({ notes: [] }) : answer(null, 401));
  assert.deepEqual(plain(await createConnection({ ...blocked, fetch }).connect()), { graph: { notes: [] } });
});

test("a slow answer is reported first and given up later", async () => {
  const timers = fakeTimers();
  const fetch = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  let slow = 0;
  const connecting = createConnection({ ...browserAt("http://127.0.0.1:1/"), fetch, ...timers }).connect({ onSlow: () => { slow += 1; } });
  await settle();
  timers.fire(3000);
  assert.equal(slow, 1);
  timers.fire(20000);
  assert.deepEqual(plain(await connecting), { reason: "slow" });
});

test("typing sends one request, and an answer that comes too late is dropped", async () => {
  const timers = fakeTimers();
  const asked = [];
  // Ignores the abort, as an answer already on its way would.
  const fetch = url => new Promise(resolve => asked.push({ query: new URLSearchParams(url.split("?")[1]).get("q"), resolve }));
  const connection = createConnection({ ...browserAt("http://127.0.0.1:1/"), fetch, ...timers });
  const first = connection.search("a");
  const second = connection.search("ab");
  timers.fire(160);
  await settle();
  assert.deepEqual(asked.map(({ query }) => query), ["ab"]);
  const third = connection.search("abc");
  timers.fire(160);
  await settle();
  asked[1].resolve(answer({ results: ["new"] }));
  asked[0].resolve(answer({ results: ["old"] }));
  assert.deepEqual(plain(await Promise.all([first, second, third])), [null, null, { results: ["new"] }]);

  const last = connection.search("abcd");
  connection.cancelSearch();
  timers.fire(160);
  assert.equal(await last, null);
  assert.equal(asked.length, 2);
});

test("the ping runs once a minute while the page is visible and tells when the server is gone", async () => {
  const timers = fakeTimers();
  const page = Object.assign(new EventTarget(), { hidden: false });
  let status = 200;
  let pings = 0;
  const fetch = async () => {
    pings += 1;
    if (!status) throw new TypeError("refused");
    return answer({ version: "1" }, status);
  };
  const states = [];
  createConnection({ ...browserAt("http://127.0.0.1:1/"), fetch, ...timers }).watch(page, state => states.push(state));
  const minute = async () => {
    timers.fire(60000);
    await settle();
  };
  await minute();
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  await minute();
  assert.equal(pings, 1);
  page.hidden = false;
  status = 0;
  page.dispatchEvent(new Event("visibilitychange"));
  await settle();
  status = 401;
  await minute();
  status = 200;
  await minute();
  assert.deepEqual(states, [null, "stopped", "expired", null]);
});

// ---------------------------------------------------------------- the whole page in a pretended browser

// Accepts every drawing call and does nothing.
function fakeContext() {
  const own = { createRadialGradient: () => ({ addColorStop() {} }), createPattern: () => ({}) };
  return new Proxy(own, { get: (target, key) => target[key] ?? (() => {}) });
}

function elementClass(document, onScript) {
  return class Element extends EventTarget {
    constructor(tag) {
      super();
      Object.assign(this, { tag, children: [], attributes: {}, dataset: {}, style: {}, value: "", hidden: false, own: "", isConnected: true });
      this.classList = { add() {}, remove() {}, toggle() {} };
    }
    set textContent(text) {
      this.own = String(text);
      this.children = [];
    }
    get textContent() {
      return this.own + this.children.map(child => child.textContent ?? child).join("");
    }
    get offsetWidth() {
      return this.textContent.length * 8;
    }
    get offsetHeight() {
      return 24;
    }
    append(...nodes) {
      this.children.push(...nodes);
      if (nodes[0]?.src) onScript(nodes[0]);
    }
    replaceChildren(...nodes) {
      this.own = "";
      this.children = nodes;
    }
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
    removeAttribute(name) {
      delete this.attributes[name];
    }
    querySelector(tag) {
      return this.children.flatMap(child => [child, ...child.children || []]).find(child => child.tag === tag) || null;
    }
    contains(node) {
      return node === this || this.children.some(child => child.contains?.(node));
    }
    getBoundingClientRect() {
      return { left: 20, top: 20, right: 360, bottom: 66, width: 340, height: 46 };
    }
    getContext() {
      return (this.context ??= fakeContext());
    }
    focus() {
      const before = document.activeElement;
      if (before === this) return;
      document.activeElement = this;
      before.dispatchEvent(new Event("blur"));
      this.dispatchEvent(new Event("focus"));
    }
    setPointerCapture() {}
    scrollIntoView() {}
    select() {}
  };
}

// Fills the document with the elements of index.html that have an ID or a text.
function readElements(document, Element) {
  const byId = new Map();
  const labelled = { text: [], label: [], placeholder: [] };
  for (const [, tag, attributes] of html.matchAll(/<(\w+)([^>]*)>/g)) {
    const node = new Element(tag);
    node.hidden = /\shidden(?:\s|$)/.test(attributes);
    for (const [, name, value] of attributes.matchAll(/data-(\w+)="(\w+)"/g)) {
      node.dataset[name] = value;
      labelled[name].push(node);
    }
    const id = attributes.match(/\sid="([\w-]+)"/)?.[1];
    if (id) byId.set(id, node);
  }
  const body = new Element("body");
  Object.assign(document, {
    body, activeElement: body, head: new Element("head"), documentElement: new Element("html"), hidden: false,
    createElement: tag => new Element(tag), getElementById: id => byId.get(id) ?? assert.fail("no element " + id),
    querySelectorAll: selector => labelled[selector.match(/data-(\w+)/)[1]],
  });
}

function* quickPaint(model) {
  yield;
  const sheet = { tiles: [{ x: 0, z: 0, u: 0, v: 0, sheet: {} }], size: 1 };
  return { disc: sheet, coreDust: sheet, points: [...model.clusters, null].map(cluster => ({ cluster, color: "#fff", at: [[10, 10, 0, 1]] })) };
}

function openPage({ language = "en", url = "file:///brain/index.html", fetch, calm = false, painted = false } = {}) {
  let waiting = [];
  let time = 0;
  let frames = 0;
  const document = new EventTarget();
  readElements(document, elementClass(document, script => {
    compiled.get(script.src).runInContext(context);
    queueMicrotask(() => script.dispatchEvent(new Event("load")));
  }));
  const { location, history, storage } = browserAt(url);
  const context = vm.createContext({
    AbortController, URLSearchParams, clearTimeout, performance, document, fetch, location, history, sessionStorage: storage(),
    // Short waits are shortened further. Long ones, such as the ping and the limits of requests, never end.
    setTimeout: (run, ms = 0) => (ms < 1000 ? setTimeout(run, Math.min(ms, 5)) : undefined),
    addEventListener() {}, navigator: { language }, devicePixelRatio: 1, innerWidth: 390, innerHeight: 800,
    matchMedia: () => Object.assign(new EventTarget(), { matches: calm }),
    requestAnimationFrame: run => waiting.push(run),
    cancelAnimationFrame() {},
    Path2D: class {
      moveTo() {}
      quadraticCurveTo() {}
    },
    ImageData: class {
      constructor(width, height) {
        Object.assign(this, { width, height, data: new Uint8ClampedArray(width * height * 4) });
      }
    },
  });
  for (const file of SCRIPTS) {
    // Painting the disc takes seconds here, so only one test does it.
    if (file === "galaxy.js" && !painted) context.Brain.disc.paint = quickPaint;
    compiled.get(file).runInContext(context);
  }

  const $ = id => document.getElementById(id);
  // Runs the frame the page has asked for, if any.
  async function tick() {
    const due = waiting;
    waiting = [];
    for (const run of due) {
      time += 16;
      frames += 1;
      run(time);
    }
    await new Promise(resolve => (due.length ? setImmediate(resolve) : setTimeout(resolve, 1)));
    return due.length > 0;
  }
  return {
    $, document, Brain: context.Brain, frames: () => frames,
    async run(count = 60) {
      for (let i = 0; i < count; i += 1) await tick();
    },
    async until(reached) {
      for (let tries = 0; !reached(); tries += 1) {
        assert.ok(tries < 5000, "the page never got there");
        await tick();
      }
    },
    // Until the page has asked for no frame for a while, which is longer than any wait of its own here.
    async rest() {
      for (let quiet = 0, tries = 0; quiet < 40; tries += 1) {
        assert.ok(tries < 5000, "the page never came to rest");
        quiet = await tick() ? 0 : quiet + 1;
      }
    },
    type(text) {
      $("query").focus();
      $("query").value = text;
      $("query").dispatchEvent(new Event("input"));
    },
    key: (id, key) => $(id).dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key })),
    point: (type, x, y) => $("sky").dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0 })),
  };
}

test("without a server the page shows sample data, says so, and stops drawing when nothing moves", async () => {
  const page = openPage({ language: "tr-TR", calm: true, painted: true });
  await page.until(() => !page.$("finder").hidden);
  assert.equal(page.$("sample").hidden, false);
  assert.equal(page.$("sample").textContent, "Örnek veri");
  assert.equal(page.document.documentElement.lang, "tr");
  await page.rest();
  const before = page.frames();
  await page.run();
  assert.equal(page.frames(), before);

  page.type("hiçbiryerdeyok");
  assert.match(page.$("status").textContent, /sonuç yok/);
  page.type("test");
  assert.ok(page.$("results").children.length > 0);
  page.key("query", "Enter");
  assert.equal(page.$("panel").hidden, false);
  assert.ok(page.$("note-title").textContent);
  await page.run();
  page.$("close").dispatchEvent(new Event("click"));
  assert.equal(page.$("panel").hidden, true);
});

test("the galaxy answers the pointer and the keyboard while it moves", async () => {
  const page = openPage();
  await page.until(() => !page.$("finder").hidden);
  await page.run(250);
  const [name] = page.$("names").children;
  name.focus();
  await page.run(5);
  name.dispatchEvent(new Event("click"));
  await page.run();
  for (const key of ["ArrowLeft", "+", "-", "Enter", "0"]) page.key("sky", key);
  await page.run();
  let tips = 0;
  for (let x = 0; x < 390; x += 6) {
    page.point("pointermove", x, 400);
    if (!page.$("tip").hidden) tips += 1;
  }
  assert.ok(tips > 0, "some note lies under the pointer");
  page.point("pointerdown", 200, 400);
  page.point("pointermove", 240, 420);
  await page.run(5);
  page.point("pointerup", 240, 420);
  await page.run(5);
  assert.equal(page.$("panel").hidden, true, "a drag opens nothing");
});

test("the legend names only the kinds of notes that occur", async () => {
  const data = graph([6, 3]);
  data.notes.forEach((note, i) => { note.type = i % 2 ? "decision" : "card"; });
  const fetch = async (url, { headers }) => {
    const { pathname } = new URL(url, "http://127.0.0.1:1");
    if (pathname === "/api/session") return answer({ token: "t" });
    return !headers.Authorization ? answer(null, 401) : answer(pathname === "/api/graph" ? data : {});
  };
  const page = openPage({ url: "http://127.0.0.1:1/#code", fetch });
  await page.until(() => !page.$("finder").hidden);
  const { types } = Brain.strings.STRINGS.en;
  assert.deepEqual([...page.$("legend").children].map(item => item.textContent), [types.card, types.decision]);
});

test("with a server the page shows only its notes, its search results and full texts", async () => {  const data = graph([12, 1], 3);
  data.notes[0] = { ...data.notes[0], title: "<b>Bold</b>", text: "Short", truncated: true };
  let down = false;
  const fetch = async (url, { headers }) => {
    if (down) throw new TypeError("refused");
    const { pathname, searchParams } = new URL(url, "http://127.0.0.1:1");
    if (pathname === "/api/session") return answer({ token: "t" });
    if (!headers.Authorization) return answer(null, 401);
    if (pathname === "/api/graph") return answer(data);
    if (pathname === "/api/note") return answer({ ...data.notes[0], text: "The full text" });
    assert.equal(searchParams.get("q"), "bold");
    return answer({ total: 9, results: [{ id: "n0", excerpt: "a bold word", highlights: [[2, 6]] }, { id: "new" }] });
  };
  const page = openPage({ url: "http://127.0.0.1:1/#code", fetch });
  await page.until(() => !page.$("finder").hidden);
  assert.equal(page.Brain.sampleData, undefined);
  assert.equal(page.$("sample").hidden, true);
  assert.equal(page.$("notice").hidden, true);
  assert.equal(page.$("names").children.length, 3);

  page.type("bold");
  assert.equal(page.$("status").textContent, t.searching);
  await page.until(() => page.$("status").textContent !== t.searching);
  assert.equal(page.$("status").textContent, t.foundSome(9, 1) + ". " + t.newNotes);
  page.key("query", "Enter");
  assert.equal(page.$("note-title").textContent, "<b>Bold</b>");
  assert.equal(page.$("note-more").textContent, t.textLoading);
  await page.until(() => page.$("note-more").hidden);
  assert.equal(page.$("note-text").textContent, "The full text");

  down = true;
  page.type("note");
  await page.until(() => page.$("status").textContent !== t.searching);
  assert.equal(page.$("status").textContent, t.searchLocal);
  assert.equal(page.$("notice-title").textContent, t.notices.stopped[0]);
});

test("an empty brain, an expired code, a stopped server and an error each say what to do", async () => {
  const emptyBrain = async (url, { headers }) => {
    if (url === "/api/session") return answer({ token: "t" });
    return headers.Authorization ? answer({ projects: [], notes: [], links: [] }) : answer(null, 401);
  };
  for (const [kind, fetch] of [
    ["empty", emptyBrain],
    ["expired", async () => answer(null, 401)],
    ["stopped", async () => { throw new TypeError("refused"); }],
    ["failed", async () => answer(null, 500)],
  ]) {
    const page = openPage({ url: "http://127.0.0.1:1/#code", fetch, calm: true });
    await page.until(() => page.frames() > 0);
    assert.equal(page.$("notice").hidden, false, kind);
    assert.equal(page.$("notice-title").textContent, t.notices[kind][0]);
    assert.equal(page.$("notice-reload").hidden, kind !== "failed");
    assert.equal(page.$("finder").hidden, true);
    assert.equal(page.Brain.sampleData, undefined);
  }
});
