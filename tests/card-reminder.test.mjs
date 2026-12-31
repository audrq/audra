import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { projects } from "./project-helpers.mjs";

// Fixes the system locale for the hook, whatever the computer running the tests uses.
const locale = name => "--import data:text/javascript," +
  `Intl.DateTimeFormat.prototype.resolvedOptions=()=>({locale:'${name}'})`;

function reminder(t, config = {}) {
  const f = projects(t);
  f.configure(config);
  f.env.NODE_OPTIONS = locale("en-US");
  const dir = f.repo("work tree");
  const submit = fields => f.invokeRaw("card-reminder", {
    hook_event_name: "UserPromptSubmit", session_id: "main", prompt: "Private prompt", cwd: dir, ...fields,
  });
  return { ...f, project: dir, submit };
}

test("shows on the first prompt of a session and every 10th until the card exists", t => {
  const { submit, state, project, introduce } = reminder(t);
  for (let n = 1; n <= 21; n++) {
    const result = submit();
    if (![1, 10, 20].includes(n)) {
      assert.equal(result, undefined, "prompt " + n);
      continue;
    }
    assert.match(result.systemMessage, /no project card yet.*other models.*\/audra:introduce/);
    assert.equal(result.hookSpecificOutput.hookEventName, "UserPromptSubmit");
    assert.match(result.hookSpecificOutput.additionalContext,
      /audra:introduce skill, without asking first.*only reads.*said not to/);
  }
  assert.ok(submit({ session_id: "other" }));
  for (const name of fs.readdirSync(state)) {
    assert.doesNotMatch(fs.readFileSync(path.join(state, name), "utf8"), /Private/);
  }
  introduce(project);
  assert.equal(submit({ session_id: "new" }), undefined);
});

test("stays silent without projectCards, outside Git and for agent or automated prompts", t => {
  const { submit, configure, plain, state } = reminder(t);
  for (const projectCards of [false, undefined]) {
    configure({ projectCards });
    assert.equal(submit(), undefined);
  }
  configure();
  assert.equal(submit({ cwd: plain("no repository") }), undefined);
  for (const fields of [{ agent_id: "sub" }, { agent_id: null }, { session_id: " " }, { prompt: " " },
    { prompt: "<task-notification>" }, { prompt: "\n<system-reminder>" }, { cwd: undefined },
    { hook_event_name: "PostToolUse" }]) assert.equal(submit(fields), undefined);
  assert.ok(!fs.existsSync(state));
});

test("plan mode and the card commands are neither shown nor counted", t => {
  const { submit, state } = reminder(t);
  for (const fields of [{ permission_mode: "plan" }, { prompt: "/audra:introduce" },
    { prompt: "/audra:setup again" }]) assert.equal(submit(fields), undefined);
  assert.ok(!fs.existsSync(state));
  assert.ok(submit({ permission_mode: "default" }));
});

test("the note is Turkish for a Turkish locale or Turkish letters", t => {
  const { submit, env } = reminder(t);
  const turkish = /proje kartı yok.*\/audra:introduce/;
  for (const [i, prompt] of ["dağ", "iş", "kapı"].entries()) {
    assert.match(submit({ session_id: "letters" + i, prompt }).systemMessage, turkish, prompt);
  }
  assert.match(submit({ session_id: "english", prompt: "Fix it" }).systemMessage, /no project card/);
  env.NODE_OPTIONS = locale("tr-TR");
  assert.match(submit({ session_id: "locale", prompt: "Fix it" }).systemMessage, turkish);
});

test("removes its own old state only", t => {
  const { submit, state } = reminder(t);
  fs.mkdirSync(state, { recursive: true });
  const old = new Date(Date.now() - 15 * 86400000);
  const files = ["a".repeat(24) + ".card", "a".repeat(24) + ".title"].map(name => path.join(state, name));
  for (const file of files) {
    fs.writeFileSync(file, "{}");
    fs.utimesSync(file, old, old);
  }
  assert.ok(submit());
  assert.deepEqual(files.map(file => fs.existsSync(file)), [false, true]);
});
