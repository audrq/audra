import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { defaults, fixture, root } from "./helpers.mjs";

// Fixes the system locale for the hook, whatever the computer running the tests uses.
const locale = name => "--import data:text/javascript," +
  `Intl.DateTimeFormat.prototype.resolvedOptions=()=>({locale:'${name}'})`;

function start(t) {
  const f = fixture(t);
  f.env.NODE_OPTIONS = locale("en-US");
  const submit = fields => f.invokeRaw("setup-start", {
    hook_event_name: "UserPromptSubmit", session_id: "main", prompt: "Private prompt", ...fields,
  });
  const script = (...args) => {
    const result = spawnSync(process.execPath, [path.join(root, "scripts", "setup.mjs"), ...args],
      { cwd: f.dir, env: f.env, encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
  };
  return { ...f, submit, script };
}

const stored = home => fs.readdirSync(home).map(name => fs.readFileSync(path.join(home, name), "utf8")).join("");

test("asks on the first message of a session, in three sessions at most", t => {
  const { submit, home } = start(t);
  for (const session_id of ["one", "two", "three"]) {
    const result = submit({ session_id });
    assert.match(result.systemMessage, /isn't set up yet/);
    assert.equal(result.hookSpecificOutput.hookEventName, "UserPromptSubmit");
    assert.match(result.hookSpecificOutput.additionalContext,
      /audra:setup.*about two minutes.*now or later.*Not now/);
    assert.equal(submit({ session_id }), undefined);
  }
  assert.equal(submit({ session_id: "four" }), undefined);
  assert.doesNotMatch(stored(home), /Private|three/);
});

test("works before the data directory exists", t => {
  const { submit, home } = start(t);
  fs.rmdirSync(home);
  assert.ok(submit());
  assert.equal(submit(), undefined);
});

test("does nothing once there is a config, even a broken one", t => {
  const { submit, configure, home } = start(t);
  for (const config of ["{", JSON.stringify(defaults)]) {
    configure(config);
    assert.equal(submit(), undefined);
    assert.deepEqual(fs.readdirSync(home), ["config.json"]);
  }
});

test("not now is remembered until setup is saved", t => {
  const { submit, script, home, dir } = start(t);
  assert.ok(submit());
  script("later");
  assert.equal(submit({ session_id: "next" }), undefined);

  const input = path.join(dir, "answers.json");
  fs.writeFileSync(input, JSON.stringify({ mode: "single" }));
  script("save", "--host", "claude", "--input", input);
  assert.deepEqual(fs.readdirSync(home).sort(), ["config.json", "lessons", "seen-version.json"]);
});

test("leaves the setup command and the answers after it alone", t => {
  const { submit } = start(t);
  assert.equal(submit({ prompt: " /audra:setup" }), undefined);
  assert.equal(submit({ prompt: "1" }), undefined);
});

test("stays silent for agent, automated and plan mode prompts", t => {
  const { submit, home } = start(t);
  for (const fields of [{ agent_id: "sub" }, { agent_id: null }, { session_id: " " }, { prompt: " " },
    { prompt: "<task-notification>" }, { prompt: "\n<system-reminder>" }, { permission_mode: "plan" },
    { hook_event_name: "PostToolUse" }]) assert.equal(submit(fields), undefined);
  assert.deepEqual(fs.readdirSync(home), []);
});

test("a non-interactive run is left alone and not counted", t => {
  const { submit, env, home } = start(t);
  env.CLAUDE_CODE_ENTRYPOINT = "sdk-cli";
  assert.equal(submit(), undefined);
  assert.deepEqual(fs.readdirSync(home), []);
  env.CLAUDE_CODE_ENTRYPOINT = "cli";
  assert.ok(submit());
});

test("a data directory that a project points at is left alone", t => {
  const { submit, env, dir } = start(t);
  const project = path.join(dir, "project");
  fs.mkdirSync(path.join(project, ".git"), { recursive: true });
  fs.mkdirSync(path.join(project, "sub"));
  env.CLAUDE_CONFIG_DIR = path.join(dir, "claude");
  for (const home of ["audra", path.join(project, "data")]) {
    env.AUDRA_HOME = home;
    assert.equal(submit({ cwd: path.join(project, "sub") }), undefined, home);
  }
  assert.ok(!fs.existsSync(path.join(project, "data")));
  // Claude's own folder can be a repository that holds AUDRA_HOME.
  env.CLAUDE_CONFIG_DIR = project;
  env.AUDRA_HOME = path.join(project, "data");
  assert.ok(submit({ cwd: project, session_id: "claude folder" }));
  env.AUDRA_HOME = "";
  assert.ok(submit({ cwd: project, session_id: "default" }));
});

test("the note is Turkish for a Turkish locale or Turkish letters", t => {
  const { submit, env } = start(t);
  assert.match(submit({ session_id: "letters", prompt: "kapı" }).systemMessage, /kurulmadı/);
  env.NODE_OPTIONS = locale("tr-TR");
  assert.match(submit({ session_id: "locale", prompt: "Fix it" }).systemMessage, /kurulmadı/);
});
