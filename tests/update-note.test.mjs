// The one line about what is new after an update.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { NEWS } from "../hooks/lib/news.mjs";
import { growRecord } from "../scripts/brain/store.mjs";
import { findProject } from "../scripts/project-card.mjs";
import { brain, until } from "./brain-helpers.mjs";
import { root } from "./helpers.mjs";

const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const locale = "--import data:text/javascript,Intl.DateTimeFormat.prototype.resolvedOptions=()=>({locale:'en-US'})";

function updated(t, settings = { enabled: false }) {
  const b = brain(t, settings);
  b.env.NODE_OPTIONS = locale;
  const event = fields => ({ hook_event_name: "UserPromptSubmit", session_id: "main", prompt: "Private prompt", cwd: b.dir, ...fields });
  const see = seen => (seen ? b.write(b.file("seen-version.json"), JSON.stringify({ version: seen })) : fs.rmSync(b.file("seen-version.json"), { force: true }));
  const seen = () => (fs.existsSync(b.file("seen-version.json")) ? JSON.parse(fs.readFileSync(b.file("seen-version.json"), "utf8")).version : null);
  return { ...b, event, see, seen, submit: fields => b.invokeRaw("update-note", event(fields)) };
}

test("the first message after an update shows what is new, once", t => {
  const u = updated(t);
  // Settings without a record come from a version that didn't keep one.
  for (const before of [null, "0.12.1", "0.9.10"]) {
    u.see(before);
    assert.deepEqual(u.submit(), {
      systemMessage: `Audra was updated to ${version}: ${NEWS[version].en}`, hookSpecificOutput: { hookEventName: "UserPromptSubmit" },
    });
    assert.equal(u.seen(), version);
    assert.equal(u.submit(), undefined);
  }
  u.see(null);
  assert.equal(u.submit({ prompt: "dağ" }).systemMessage, `Audra ${version} sürümüne güncellendi: ${NEWS[version].tr}`);
});

test("the same and a newer version are no news", t => {
  const u = updated(t);
  for (const seen of [version, "99.0.0"]) {
    u.see(seen);
    assert.equal(u.submit(), undefined);
    assert.equal(u.seen(), seen);
  }
});

test("a new user hears no news, and the first setup records the version", t => {
  const u = updated(t);
  fs.rmSync(u.file("config.json"));
  assert.equal(u.submit(), undefined);
  assert.equal(u.seen(), null);
  const answers = path.join(u.dir, "answers.json");
  u.write(answers, JSON.stringify({ mode: "single", advisor: "claude" }));
  const save = () => spawnSync(process.execPath, [path.join(root, "scripts", "setup.mjs"), "save", "--host", "claude", "--input", answers],
    { cwd: u.dir, env: u.env, encoding: "utf8" });
  assert.equal(save().status, 0);
  assert.equal(u.seen(), version);
  assert.equal(u.submit(), undefined);
  // Changing the settings after an update must not swallow the news.
  u.see("0.12.1");
  assert.equal(save().status, 0);
  assert.equal(u.seen(), "0.12.1");
});

test("messages nobody reads don't use up the news", t => {
  const u = updated(t);
  for (const fields of [{ agent_id: "sub" }, { agent_id: null }, { prompt: "<task-notification>" }, { prompt: " " },
    { prompt: "/audra:setup" }, { hook_event_name: "PostToolUse" }]) assert.equal(u.submit(fields), undefined);
  u.env.CLAUDE_CODE_ENTRYPOINT = "sdk-cli";
  assert.equal(u.submit(), undefined);
  delete u.env.CLAUDE_CODE_ENTRYPOINT;
  assert.equal(u.seen(), null);
  assert.ok(u.submit());
});

test("sessions that send a message at the same time show it only once", async t => {
  const u = updated(t);
  const outputs = await Promise.all(Array.from({ length: 6 }, () => new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(root, "hooks", "update-note.mjs")], { cwd: u.dir, env: u.env });
    let out = "";
    child.stdout.on("data", text => { out += text; });
    child.on("close", () => resolve(out));
    child.stdin.end(JSON.stringify(u.event()));
  })));
  assert.equal(outputs.filter(Boolean).length, 1);
  assert.ok(!fs.existsSync(u.file("seen-version.lock")));
});

test("it waits for a message at which the brain has nothing to say", async t => {
  const u = updated(t, {});
  const dir = u.repo("alpha");
  assert.equal(u.submit({ cwd: dir }), undefined, "the project is about to join");
  await u.call("join", "--cwd", dir);
  const record = growRecord(u.file("brain"), findProject(dir).id);
  u.write(record, "{}");
  assert.equal(u.submit({ cwd: dir }), undefined, "it has just joined");
  fs.rmSync(record);
  assert.ok(u.submit({ cwd: dir }));
});

test("without a place for the record there is no note and no error", async t => {
  const u = updated(t);
  fs.mkdirSync(path.join(u.file("seen-version.json"), "in the way"), { recursive: true });
  assert.equal(u.submit(), undefined);
  // A lock left by a crash goes away after a while.
  fs.rmSync(u.file("seen-version.json"), { recursive: true });
  const lock = u.file("seen-version.lock");
  u.write(lock, "");
  assert.equal(u.submit(), undefined);
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(lock, old, old);
  assert.equal(u.submit(), undefined);
  assert.ok(u.submit());
  await until(() => !fs.existsSync(lock), "the lock to go");
});
