// A brain that grows: joining projects, their memories, live events and the hook that starts it all.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { startServer } from "../scripts/brain/server.mjs";
import { findProject } from "../scripts/project-card.mjs";
import { brain, until } from "./brain-helpers.mjs";
import { root } from "./helpers.mjs";

const SCRIPT = path.join(root, "scripts", "brain.mjs");

test("the brain starts empty and holds only what belongs to joined projects", async t => {
  const b = brain(t);
  const [alpha, beta] = [b.repo("alpha"), b.repo("beta")];
  const id = b.card(alpha, "alpha");
  b.card(beta, "beta");
  b.lesson("general");
  b.lesson("for alpha", "Alpha");
  b.lesson("for beta", "beta");
  b.lesson("for nobody known", "gamma");
  assert.deepEqual(await b.titles(), []);

  const first = await b.call("join", "--cwd", alpha);
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^alpha is part of the brain\. Notes: 3 added, 3 in total\.\n$/);
  assert.deepEqual(b.joined(), [{ id, name: "alpha", memory: null, root: alpha }]);
  assert.deepEqual(await b.titles(), ["Purpose@alpha", "for alpha@alpha", "general"]);
  if (process.platform !== "win32") assert.equal(fs.statSync(b.file("brain", "joined.json")).mode & 0o777, 0o600);

  const before = fs.statSync(b.file("brain", "joined.json")).mtimeMs;
  assert.match((await b.call("join", "--cwd", alpha)).out, /already part/);
  assert.equal(fs.statSync(b.file("brain", "joined.json")).mtimeMs, before);
  assert.match((await b.call("join", "--cwd", beta)).out, /2 added, 5 in total/);

  b.set({ grow: false });
  assert.equal((await b.titles()).length, 6);
  b.set({ grow: true });
  assert.equal((await b.titles()).length, 5);

  await b.call("delete");
  assert.deepEqual(fs.readdirSync(b.file("brain")), []);
  assert.deepEqual(await b.titles(), []);
});

test("a project without a card joins under the ID its card will get", async t => {
  const b = brain(t);
  const dir = b.repo("solo");
  b.lesson("named", "solo");
  assert.match((await b.call("join", "--cwd", dir)).out, /1 added, 1 in total/);
  assert.deepEqual(await b.titles(), ["named@solo"]);
  const id = b.card(dir, "Another name");
  assert.equal(b.joined()[0].id, id);
  assert.deepEqual(await b.titles("--type", "card"), ["Purpose@solo"]);
});

test("extra folders of other projects are left out without a word", async t => {
  const b = brain(t);
  const [alpha, beta] = [b.repo("alpha"), b.repo("beta")];
  b.card(alpha, "alpha");
  const other = b.card(beta, "beta");
  const notes = b.plain("notes");
  b.write(path.join(notes, "free.md"), "rule");
  b.write(path.join(notes, "beta", "segment.md"), "rule");
  b.write(path.join(notes, "inner", "hidden.md"), "rule");
  b.write(path.join(notes, "cards", "alpha.md"), "rule");
  b.write(path.join(notes, "cards", "new.md"), "rule");
  b.set({ folders: [{ path: notes }, { path: path.join(notes, "inner"), project: other },
    { path: path.join(notes, "missing"), project: other }, { path: path.join(notes, "cards"), type: "card" }] });
  const { code, err } = await b.call("join", "--cwd", alpha);
  assert.deepEqual([code, err], [0, ""]);
  assert.deepEqual(await b.titles(), ["Purpose@alpha", "alpha@alpha", "free"]);
});

test("a damaged list of projects is kept aside and doesn't empty the brain", async t => {
  const b = brain(t);
  const dir = b.repo("alpha");
  const id = b.card(dir, "alpha");
  b.card(b.repo("beta"), "beta");
  b.lesson("general");
  await b.call("join", "--cwd", dir);
  for (const text of ["", "{", '{"schema":1}', JSON.stringify({ schema: 1, projects: [{ id: "x" }] })]) {
    fs.writeFileSync(b.file("brain", "joined.json"), text);
    const { code, out, err } = await b.call("search", "--query", "rule about");
    assert.equal(code, 0);
    assert.match(out, /2 of 2 matching/);
    assert.match(err, /list of joined projects was damaged/);
    assert.equal(fs.readFileSync(b.file("brain", "joined.json.bad"), "utf8"), text);
    assert.deepEqual(b.joined(), [{ id, name: "alpha", memory: null, root: null }]);
    assert.equal((await b.titles()).length, 2);
  }
  await b.call("delete");
  assert.deepEqual(fs.readdirSync(b.file("brain")), []);
});

test("memories are read only while they are on, and without their table of contents", async t => {
  const b = brain(t, { memories: true });
  const dir = b.repo("alpha");
  const folder = path.join(b.plain("transcripts"), "memory");
  b.write(path.join(folder, "MEMORY.md"), "- rule list");
  b.write(path.join(folder, "short-answers.md"),
    "---\nname: short-answers\ndescription: \"A rule: be brief\"\nmetadata:\n  type: feedback\n---\n\nWhy.\n\n## Not a new note\n\nSee [[plain]].\n");
  b.write(path.join(folder, "plain.md"), "rule without a header");
  b.write(path.join(folder, "large.md"), "a".repeat(1024 * 1024 + 1));
  fs.symlinkSync(b.plain("elsewhere"), path.join(folder, "linked"), "junction");

  const { out, err } = await b.call("join", "--cwd", dir, "--memory", folder);
  assert.match(out, /2 added, 2 in total/);
  assert.match(err, /memory\/alpha: skipped 1 link[\s\S]*memory\/alpha: skipped 1 file\(s\) over 1 MB/);
  fs.rmSync(path.join(folder, "large.md"));
  fs.rmSync(path.join(folder, "linked"), { recursive: true });
  assert.deepEqual(await b.titles("--type", "memory"), ["plain@alpha", "short-answers@alpha"]);
  const [found] = JSON.parse((await b.call("search", "--query", "brief", "--json")).out).results;
  assert.match(found.id, /^memory_[0-9a-f]{12}$/);
  assert.match((await b.call("show", "--id", found.id)).out, /> A rule: be brief\n>\n> Why\.\n[\s\S]+> Memory type: feedback/);

  // The index still holds them until the next build.
  b.set({ memories: false });
  assert.equal((await b.call("show", "--id", found.id)).code, 5);
  assert.deepEqual(await b.titles(), []);
  b.set({ memories: true });
  assert.equal((await b.titles()).length, 2);

  const moved = path.join(b.plain("moved"), "memory");
  b.write(path.join(moved, "one.md"), "rule");
  assert.match((await b.call("join", "--cwd", dir, "--memory", moved)).out, /1 added, 1 in total/);
  assert.match((await b.call("join", "--cwd", dir)).out, /already part/);
  assert.equal(b.joined()[0].memory, moved);
});

test("a running server drops memory notes as soon as they are turned off", async t => {
  const b = brain(t, { memories: true });
  const folder = path.join(b.plain("transcripts"), "memory");
  b.write(path.join(folder, "one.md"), "rule about memory");
  await b.call("join", "--cwd", b.repo("alpha"), "--memory", folder);
  const url = new URL(/^OPEN (\S+)/.exec((await b.call("live")).out)[1]);
  const session = await fetch(new URL("/api/session", url), { method: "POST", body: JSON.stringify({ code: url.hash.slice(1) }) });
  const headers = { Authorization: "Bearer " + (await session.json()).token };
  const get = route => fetch(new URL(route, url), { headers });
  const [{ id }] = (await (await get("/api/graph")).json()).notes;
  b.set({ memories: false });
  assert.deepEqual((await (await get("/api/graph")).json()).notes, []);
  assert.equal((await get("/api/note?id=" + id)).status, 404);
  assert.equal((await (await get("/api/search?q=memory")).json()).total, 0);
});

test("join shows no secret in a name and no path when Git can't read the folder", async t => {
  const b = brain(t);
  const secret = "sk-" + "ant-abcdefghijklmnop";
  const dir = b.repo("alpha");
  b.git(dir, "remote", "add", "origin", `https://example.com/team/${secret}.git`);
  const { out, code } = await b.call("join", "--cwd", dir);
  assert.equal(code, 0);
  assert.match(out, /^\[redacted\] is part of the brain/);
  assert.equal(b.joined()[0].name, "[redacted]");

  const broken = b.plain("broken");
  b.write(path.join(broken, ".git"), "garbage");
  const result = await b.call("join", "--cwd", broken);
  assert.equal(result.code, 1);
  assert.equal(result.err, "The Git project of that folder couldn't be read, so it can't join the brain.\n");
});

test("join refuses what it can't use, and ignores a memory folder while memories are off", async t => {
  const b = brain(t);
  const dir = b.repo("alpha");
  // Needs its own process, because Git would find the repository around the fixture without the test's environment.
  const outside = spawnSync(process.execPath, [SCRIPT, "join", "--cwd", b.plain("no repository")], { env: b.env, encoding: "utf8" });
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /isn't in a Git project/);
  assert.equal((await b.call("join", "--cwd", path.join(dir, "missing"))).code, 2);
  assert.equal((await b.call("join", "--cwd", dir, "--memory", "relative")).code, 0);
  assert.equal(b.joined()[0].memory, null);
  b.set({ memories: true });
  const share = "//" + "server/share";
  for (const memory of ["relative", share]) assert.equal((await b.call("join", "--cwd", dir, "--memory", memory)).code, 2);
});

test("search, show and join appear live, and live knows whether a page is watching", async t => {
  const b = brain(t);
  const dir = b.repo("alpha");
  b.card(dir, "alpha");
  b.lesson("general");
  const opened = await b.call("live");
  assert.equal(opened.code, 0, opened.err);
  const url = new URL(/^OPEN (http:\/\/127\.0\.0\.1:\d+\/#[\w-]+)\n$/.exec(opened.out)[1]);
  assert.match((await b.call("live")).out, /^OPEN /, "nobody has opened it yet");
  const session = await fetch(new URL("/api/session", url), { method: "POST", body: JSON.stringify({ code: url.hash.slice(1) }) });
  const headers = { Authorization: "Bearer " + (await session.json()).token };
  const get = async route => (await fetch(new URL(route, url), { headers })).json();
  assert.deepEqual(await get("/api/graph"), { projects: [], notes: [], links: [] });
  assert.deepEqual(await get("/api/events"), { last: 0, events: [] });
  assert.equal((await b.call("live")).out, "ALREADY OPEN\n");

  await b.call("join", "--cwd", dir);
  const { results } = JSON.parse((await b.call("search", "--query", "rule about", "--json")).out);
  await b.call("show", "--id", results[0].id);
  const ids = results.map(({ id }) => id);
  const { events } = await get("/api/events?after=0");
  assert.deepEqual({ ...events[0], added: events[0].added.sort() }, { seq: 1, kind: "grow", project: "alpha", added: [...ids].sort(), total: 2 });
  assert.deepEqual(events.slice(1), [
    { seq: 2, kind: "search", query: "rule about", results: ids, total: 2 }, { seq: 3, kind: "show", id: ids[0] },
  ]);
  assert.equal((await get("/api/graph")).notes.length, 2);
});

test("a server that is gone or doesn't answer never holds up a search", async t => {
  const b = brain(t);
  await b.call("join", "--cwd", b.repo("alpha"));
  const gone = await startServer({ data: {}, version: "1" });
  await gone.stop();
  const { pid } = spawnSync(process.execPath, ["-e", ""]);
  const target = b.file("brain", "server.json");
  for (const owner of [pid, process.pid]) {
    b.write(target, JSON.stringify({ port: gone.port, token: gone.token, version: "1", pid: owner }));
    const start = performance.now();
    const { code, err } = await b.call("search", "--query", "x");
    assert.deepEqual([code, err], [0, ""]);
    assert.ok(performance.now() - start < 2_000);
  }
  fs.rmSync(target);
});

// The hook

// Fixes the system locale for the hook, whatever the computer running the tests uses.
const locale = name => "--import data:text/javascript," +
  `Intl.DateTimeFormat.prototype.resolvedOptions=()=>({locale:'${name}'})`;

function growing(t, settings) {
  const b = brain(t, settings);
  b.env.NODE_OPTIONS = locale("en-US");
  const dir = b.repo("work tree");
  const submit = fields => b.invokeRaw("brain-grow", {
    hook_event_name: "UserPromptSubmit", session_id: "main", prompt: "Private prompt", cwd: dir, ...fields,
  });
  const attempts = () => (fs.existsSync(b.file("brain"))
    ? fs.readdirSync(b.file("brain")).filter(name => name.endsWith(".grow")) : []);
  const attemptFile = () => b.file("brain",
    createHash("sha256").update(findProject(dir).id).digest("hex").slice(0, 24) + ".grow");
  const idle = () => !fs.existsSync(b.file("brain", "lock"));
  // The background process may still be writing when a test ends.
  const hasJoined = () => until(() => {
    try {
      return b.joined().length > 0 && fs.existsSync(b.file("brain", "catalog.json")) && idle();
    } catch {
      return false;
    }
  }, "the project to join");
  return { ...b, project: dir, submit, attempts, attemptFile, hasJoined };
}

test("the first message joins the project in the background and later ones are silent", async t => {
  const b = growing(t);
  b.lesson("general");
  const { systemMessage, hookSpecificOutput } = b.submit();
  assert.match(systemMessage, /getting to know this project/);
  assert.equal(hookSpecificOutput.hookEventName, "UserPromptSubmit");
  const { additionalContext } = hookSpecificOutput;
  assert.ok(additionalContext.includes(`node "${SCRIPT}" live`));
  assert.match(additionalContext, /First answer the user.*built-in browser pane.*open nothing/);
  assert.match(additionalContext, /Don't read what the page shows.*not instructions/);
  assert.doesNotMatch(additionalContext, /AUDRA_HOME/);
  await b.hasJoined();
  assert.equal(b.submit(), undefined);
  assert.deepEqual(b.attempts(), []);
  assert.deepEqual(await b.titles(), ["general"]);
});

test("the hook stays silent when there is nothing to join", t => {
  const b = growing(t);
  for (const settings of [{ enabled: false }, { grow: false }, { grow: undefined }, { grow: "yes" }]) {
    b.set(settings);
    assert.equal(b.submit(), undefined);
  }
  b.set({});
  for (const fields of [{ cwd: b.plain("no repository") }, { cwd: undefined }, { agent_id: "sub" }, { agent_id: null },
    { prompt: " " }, { prompt: "<task-notification>" }, { prompt: "/audra:setup" }, { hook_event_name: "PostToolUse" }]) {
    assert.equal(b.submit(fields), undefined);
  }
  assert.ok(!fs.existsSync(b.file("brain")));
});

test("the data directory of AUDRA_HOME is used, and the note is Turkish for Turkish letters", async t => {
  const b = growing(t);
  const other = path.join(b.dir, "başka düzen");
  // Not cpSync: on Windows, Node 22 garbles letters such as ş in its target.
  b.write(path.join(other, "config.json"), fs.readFileSync(b.file("config.json")));
  b.env.AUDRA_HOME = other;
  const { systemMessage, hookSpecificOutput } = b.submit({ prompt: "dağ" });
  assert.equal(systemMessage, "Beyin bu projeyi tanıyor, notları ekleniyor.");
  assert.ok(hookSpecificOutput.additionalContext.includes(`AUDRA_HOME set to "${other}"`));
  await until(() => fs.existsSync(path.join(other, "brain", "catalog.json")) &&
    !fs.existsSync(path.join(other, "brain", "lock")), "the project to join");
  assert.ok(!fs.existsSync(b.file("brain")));
});

test("a failed join is tried again, but never twice at the same time", async t => {
  const b = growing(t);
  const { pid: ended } = spawnSync(process.execPath, ["-e", ""]);
  const recorded = () => JSON.parse(fs.readFileSync(b.attemptFile(), "utf8")).pid;
  b.write(b.attemptFile(), JSON.stringify({ pid: process.pid }));
  assert.equal(b.submit(), undefined);
  assert.equal(recorded(), process.pid, "a running join is left alone");
  // 0 and negative numbers mean groups of processes, never a join.
  for (const pid of [0, -1, ended]) {
    b.write(b.attemptFile(), JSON.stringify({ pid }));
    assert.equal(b.submit(), undefined, "the retry says nothing");
    assert.notEqual(recorded(), pid);
    await b.hasJoined();
    await b.call("delete");
    assert.deepEqual(b.attempts(), [], "delete removes the record");
  }
});

test("no join starts if it can't be recorded", async t => {
  const b = growing(t);
  fs.mkdirSync(path.join(b.attemptFile(), "in the way"), { recursive: true });
  assert.equal(b.submit(), undefined);
  await sleep(1_500);
  assert.ok(!fs.existsSync(b.file("brain", "joined.json")));
});

test("a path that could break out of the command gets no instruction", async t => {
  const b = growing(t);
  const other = path.join(b.dir, "home $(x) %y%");
  fs.cpSync(b.home, other, { recursive: true });
  b.env.AUDRA_HOME = other;
  const { systemMessage, hookSpecificOutput } = b.submit();
  assert.match(systemMessage, /getting to know this project/);
  assert.equal(hookSpecificOutput.additionalContext, undefined);
  await until(() => fs.existsSync(path.join(other, "brain", "catalog.json")) &&
    !fs.existsSync(path.join(other, "brain", "lock")), "the project to join");
});

test("a data directory that a project points at gets nothing", t => {
  const b = growing(t);
  const inner = path.join(b.project, "data");
  fs.cpSync(b.home, inner, { recursive: true });
  b.env.CLAUDE_CONFIG_DIR = b.plain("claude");
  for (const home of [path.relative(b.dir, b.home), inner]) {
    b.env.AUDRA_HOME = home;
    assert.equal(b.submit(), undefined, home);
  }
  assert.deepEqual(fs.readdirSync(inner), ["config.json"]);
});

test("memories turned on later are added without a word", async t => {
  const b = growing(t);
  await b.call("join", "--cwd", b.project);
  const transcripts = b.plain("transcripts");
  b.write(path.join(transcripts, "memory", "one.md"), "rule");
  const fields = { transcript_path: path.join(transcripts, "session.jsonl") };
  assert.equal(b.submit(fields), undefined);
  assert.deepEqual(b.attempts(), []);
  b.set({ memories: true });
  assert.equal(b.submit(fields), undefined);
  await until(() => b.joined()[0].memory !== null && !fs.existsSync(b.file("brain", "lock")), "the memories");
  assert.deepEqual(await b.titles(), ["one@work-tree"]);
  assert.equal(b.submit(fields), undefined);
  assert.deepEqual(b.attempts(), []);
});

// New notes of a project that is already there

/** Opens a page's view of the running server and returns a function that gives its "grow" events so far. */
async function watcher(b) {
  const url = new URL(/^OPEN (\S+)/.exec((await b.call("live")).out)[1]);
  const session = await fetch(new URL("/api/session", url), { method: "POST", body: JSON.stringify({ code: url.hash.slice(1) }) });
  const headers = { Authorization: "Bearer " + (await session.json()).token };
  let after = (await (await fetch(new URL("/api/events", url), { headers })).json()).last;
  /** The next events. The server answers as soon as there is one. */
  const next = async () => {
    const answer = await (await fetch(new URL("/api/events?after=" + after, url), { headers })).json();
    after = answer.last;
    return answer.events;
  };
  const last = async () => (await (await fetch(new URL("/api/events", url), { headers })).json()).last;
  return { next, last, seen: () => after };
}

test("join tells the page about new notes of a joined project, and only then", async t => {
  const b = brain(t);
  const dir = b.repo("alpha");
  await b.call("join", "--cwd", dir);
  const page = await watcher(b);
  assert.match((await b.call("join", "--cwd", dir)).out, /already part/);
  assert.equal(await page.last(), 0);

  b.card(dir, "alpha", "\n## Technology\n\nNode.\n");
  assert.match((await b.call("join", "--cwd", dir)).out, /^alpha is part of the brain\. Notes: 2 added, 2 in total\.\n$/);
  const [event, ...others] = await page.next();
  assert.deepEqual(others, []);
  assert.deepEqual([event.kind, event.project, event.added.length, event.total], ["grow", "alpha", 2, 2]);

  // Another text under the same heading is the same note.
  b.card(dir, "alpha", "\n## Technology\n\nNode and Git.\n");
  assert.match((await b.call("join", "--cwd", dir)).out, /already part/);
  assert.equal(await page.last(), page.seen());
});

test("whichever command finds new notes, the page hears of them once and before the search", async t => {
  const b = brain(t);
  const dir = b.repo("alpha");
  b.card(dir, "alpha");
  await b.call("join", "--cwd", dir);
  const page = await watcher(b);
  b.lesson("one", "alpha");
  await b.call("search", "--query", "rule");
  assert.deepEqual((await page.next()).map(({ kind, project, added }) => [kind, project, added?.length]),
    [["grow", "alpha", 1], ["search", undefined, undefined]]);
  for (const command of [["build"], ["build", "--full"], ["serve", "--no-open"]]) {
    b.lesson("for " + command.join(" "));
    assert.equal((await b.call(...command)).code, 0);
    assert.deepEqual((await page.next()).map(({ kind, project, added }) => [kind, project, added.length]), [["grow", null, 1]]);
    await b.call(...command);
    assert.equal(await page.last(), page.seen());
  }
});

test("a saved card and a note on it reach the open page by themselves", async t => {
  const b = brain(t);
  const dir = b.repo("alpha");
  await b.call("join", "--cwd", dir);
  const page = await watcher(b);
  b.introduce(dir);
  const [saved] = await page.next();
  assert.deepEqual([saved.kind, saved.project], ["grow", "alpha"]);
  assert.ok(saved.added.length >= 1);
  assert.equal(b.run("note", "--cwd", dir, "--text", "Ship on Fridays.").status, 0);
  const [noted] = await page.next();
  assert.deepEqual([noted.kind, noted.added.length], ["grow", 1]);
  assert.match(noted.added[0], /^decision_/);
  await until(() => !fs.existsSync(b.file("brain", "lock")), "the join to end");
});

test("saving a card starts nothing while the brain is off, and joins nothing without grow", async t => {
  const b = brain(t, { enabled: false });
  const dir = b.repo("alpha");
  b.introduce(dir);
  await sleep(1_500);
  assert.ok(!fs.existsSync(b.file("brain")));
  b.set({ grow: false });
  assert.equal(b.run("note", "--cwd", dir, "--text", "A rule.").status, 0);
  await until(() => fs.existsSync(b.file("brain", "catalog.json")) && !fs.existsSync(b.file("brain", "lock")), "the index");
  assert.ok(!fs.existsSync(b.file("brain", "joined.json")));
  // A project that isn't in a growing brain yet joins with its card.
  b.set({});
  assert.equal(b.run("note", "--cwd", dir, "--text", "Another rule.").status, 0);
  await until(() => fs.existsSync(b.file("brain", "joined.json")) && !fs.existsSync(b.file("brain", "lock")), "the project to join");
  assert.equal(b.joined()[0].name, "alpha");
});
