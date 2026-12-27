import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../hooks/lib/config.mjs";
import { fixture } from "./helpers.mjs";

const listing = { tools: ["set_session_title"] };
const rename = (id, session_id = "self") => ({
  type: "assistant", message: { content: [{
    type: "tool_use", name: "app__set_session_title", id, input: { session_id, title: "Private title" },
  }] },
});
const failed = id => ({
  type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true }] },
});

function session(t) {
  const f = fixture(t);
  f.configure();
  const transcript = path.join(f.dir, "session.jsonl");
  function write(...rows) {
    fs.writeFileSync(transcript, "\uFEFF" + rows.map(row => JSON.stringify(row)).join("\r\n") + "\n{");
  }
  write(listing);
  const event = {
    hook_event_name: "UserPromptSubmit", session_id: "main", prompt: "Private prompt", transcript_path: transcript,
  };
  function submit(fields) {
    const result = f.invoke("title-reminder", { ...event, ...fields });
    if (!result) return;
    assert.equal(result.hookEventName, "UserPromptSubmit");
    assert.match(result.additionalContext, /set_session_title.*session_id "self".*user chose.*Don't mention this reminder/);
    return result.additionalContext;
  }
  const file = () => path.join(f.state, fs.readdirSync(f.state).find(name => name.endsWith(".title")));
  const read = () => JSON.parse(fs.readFileSync(file(), "utf8"));
  function advance(count) {
    fs.writeFileSync(file(), JSON.stringify({ ...read(), count }));
  }
  return { ...f, submit, write, file, read, advance };
}

test("0.1.0 settings keep the plan gate active and title reminders off", t => {
  const { configure, home, invoke, submit, state } = session(t);
  configure({ titleReminder: undefined });
  assert.equal(invoke("plan-gate", {
    hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: {},
  }).permissionDecision, "deny");
  assert.equal(submit(), undefined);
  for (const titleReminder of [null, "true", 1]) {
    configure({ titleReminder });
    assert.equal(loadConfig(home), null);
  }
  configure({ titleReminder: false });
  assert.equal(loadConfig(home).titleReminder, false);
  assert.equal(submit(), undefined);
  assert.ok(!fs.existsSync(state));
});

test("malformed, agent and automated events never start a count", t => {
  const { invoke, submit, state } = session(t);
  for (const raw of ["{", "null", "[]", ""]) assert.equal(invoke("title-reminder", raw), undefined);
  for (const fields of [{ agent_id: "sub" }, { agent_id: null }, { session_id: " " },
    { session_id: 1 }, { hook_event_name: "PostToolUse" }]) assert.equal(submit(fields), undefined);
  for (const prompt of [null, 4, " ", " [SYSTEM NOTIFICATION]", "<task-notification>", "<ci-monitor-event>",
    "<side-sessions-event>", "\n<scheduled-task>", "<system-reminder>"]) assert.equal(submit({ prompt }), undefined);
  assert.ok(!fs.existsSync(state));
});

test("a listing alone enables reminders at 2, 5, 10 and every 15 prompts thereafter", t => {
  const { submit, read } = session(t);
  for (let n = 1; n <= 40; n++) {
    const message = submit();
    if ([2, 5, 10, 25, 40].includes(n)) {
      assert.match(message, /hasn't chosen.*auto-generated or scheduled-task.*topic is clear.*short descriptive title in the user's language/);
    } else assert.equal(message, undefined, "prompt " + n);
  }
  assert.deepEqual(read(), { count: 40 });
  assert.equal(submit({ session_id: "other" }), undefined);
  assert.ok(submit({ session_id: "other" }));
});

test("missing tool and unreadable transcript stay silent but still count", t => {
  const { submit, write, read, dir } = session(t);
  write({ tools: ["Read"] });
  assert.equal(submit(), undefined);
  assert.equal(submit(), undefined);
  assert.equal(read().count, 2);
  write(listing);
  assert.equal(submit(), undefined);
  assert.equal(submit(), undefined);
  assert.equal(submit({ transcript_path: path.join(dir, "missing") }), undefined);
  assert.equal(read().count, 5);
});

test("failed, other-session and sidechain renames do not set the main title", t => {
  const { submit, write } = session(t);
  write(rename("a"), failed("a"), rename("b", "other"), { ...rename("c"), isSidechain: true });
  assert.equal(submit(), undefined);
  assert.match(submit(), /hasn't chosen/);
});

test("checks follow first detection, previous checks and successful title changes by 25 prompts", t => {
  const { submit, write, advance, read } = session(t);
  write(rename("first"));
  assert.equal(submit(), undefined);
  assert.equal(submit(), undefined);
  const first = read();
  assert.match(first.title, /^[a-f0-9]{24}$/);
  assert.deepEqual(first, { count: 2, checked: 2, title: first.title });
  write(rename("first"), rename("second"), failed("second"));
  advance(25);
  assert.equal(submit(), undefined);
  assert.match(submit(), /still fit.*clearly wrong/);
  advance(50);
  assert.equal(submit(), undefined);
  assert.match(submit(), /still fit/);
  write(rename("first"), rename("third"));
  advance(76);
  assert.equal(submit(), undefined);
  assert.notEqual(read().title, first.title);
  advance(100);
  assert.equal(submit(), undefined);
  assert.match(submit(), /still fit/);
});

test("each hook cleans up only its own state, even for hash-shaped lesson IDs", t => {
  const { submit, invoke, state, file, read } = session(t);
  assert.equal(submit(), undefined);
  const title = file();
  const id = path.basename(title, ".title");
  const lesson = path.join(state, id + ".json");
  const old = new Date(Date.now() - 15 * 86400000);
  fs.utimesSync(title, old, old);
  const failure = { hook_event_name: "PostToolUseFailure", session_id: id, tool_name: "Read", error: "missing" };
  assert.equal(invoke("lessons-reminder", failure), undefined);
  assert.deepEqual(read(), { count: 1 });
  fs.utimesSync(lesson, old, old);
  assert.equal(submit(), undefined);
  assert.deepEqual(read(), { count: 1 });
  assert.match(invoke("lessons-reminder", failure).additionalContext, /audra:lessons/);
  assert.match(submit(), /hasn't chosen/);
  fs.writeFileSync(title, "{");
  assert.equal(submit(), undefined);
  assert.deepEqual(read(), { count: 1 });
});
