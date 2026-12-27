import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fixture } from "./helpers.mjs";

function event(id, command, error, tool = "Bash") {
  return {
    session_id: id, tool_name: tool, tool_input: { command }, error,
    hook_event_name: error ? "PostToolUseFailure" : "PostToolUse",
  };
}

function notebook(t) {
  const { home, env, state, configure, invoke } = fixture(t);
  configure();
  const file = id => path.join(state, id + ".json");
  const read = id => JSON.parse(fs.readFileSync(file(id), "utf8"));
  const write = (id, data) => fs.writeFileSync(file(id), JSON.stringify(data));
  function lesson(name, text) {
    const dir = path.join(home, "lessons");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  function rewind(id, minutes) {
    const data = read(id);
    for (const record of data.records) record.time -= minutes * 60000;
    for (const key in data.sent) data.sent[key] -= minutes * 60000;
    write(id, data);
  }
  function run(data, expected = false) {
    const result = invoke("lessons-reminder", data);
    if (!expected) return assert.equal(result, undefined, JSON.stringify(data));
    assert.equal(result?.hookEventName, data.hook_event_name);
    assert.match(result.additionalContext, /audra:lessons.*Record the fix/);
    return result.additionalContext;
  }
  return { env, state, file, read, write, lesson, rewind, run };
}

test("ignores invalid events, interrupts, subagents and permission or safety denials", t => {
  const { run, state } = notebook(t);
  const a = event("a", "npm", "EBUSY");
  for (const input of ["", "{", "null", {}, { ...a, agent_id: "sub" }, { ...a, is_interrupt: true },
    { ...a, error: " Exit code 1\r\n" }, { ...a, hook_event_name: "PreToolUse" },
    { ...a, error: "Permission request denied" }, { ...a, error: "Denied by safety check\nPermission required" },
    event("a", "x", null, "Read")]) run(input);
  assert.ok(!fs.existsSync(state));
});

test("matches program names across shells, isolates sessions and keeps arguments and errors private", t => {
  const { run, state, file, lesson } = notebook(t);
  lesson("files.md", "## Locked folder\n- **Symptom:** EBUSY");
  fs.mkdirSync(state);
  const old = new Date(Date.now() - 8 * 86400000);
  for (const name of ["old.json", "old.txt", "unrelated.json"]) {
    const p = path.join(state, name);
    fs.writeFileSync(p, name === "old.json" ? JSON.stringify({ records: [], sent: {} }) : "{}");
    fs.utimesSync(p, old, old);
  }
  const a = event("a", 'cd x && export A=1; X=2 "/Program Files/npm.cmd" --token sample123', "EBUSY hidden");
  run("\uFEFF" + JSON.stringify(a));
  assert.ok(!fs.existsSync(file("old")));
  assert.ok(fs.existsSync(file("unrelated")));
  assert.ok(fs.existsSync(path.join(state, "old.txt")));
  const b = event("a", '$env:Path = "a;b"; & "C:\\Program Files\\NPM.exe" sample123', "Exit code 1\nEBUSY other", "PowerShell");
  const message = run(b, true);
  assert.match(message, /\(npm\).*files\.md › Locked folder/);
  assert.doesNotMatch(message, /EBUSY|sample123|Exit code/);
  assert.doesNotMatch(fs.readFileSync(file("a"), "utf8"), /npm|EBUSY|hidden|sample123|other/i);
  run({ ...a, session_id: "another" });
});

test("normalized errors match across tools, paths and numbers within 30 minutes", t => {
  const { run, rewind } = notebook(t);
  run(event("sig", "git", "BOOM C:\\temp\\a.js line 12 0xabc"));
  assert.match(run(event("sig", "", "boom /tmp/b.py line 98 0xdef", "Edit"), true), /\(Edit\)/);
  rewind("sig", 4);
  run(event("sig", "python", "boom /tmp/c.py line 26 0xaaa"));
  const prefix = "a".repeat(200);
  run(event("long", "git", prefix + "one"));
  run(event("long", "node", prefix + "two"), true);
  run(event("window", "git", "temporary"));
  rewind("window", 31);
  run(event("window", "node", "temporary"));
  run(event("window", "python", "temporary"), true);
});

test("matches Unicode titles and symptoms, including dotted and dotless i", t => {
  const { run, lesson } = notebook(t);
  lesson("files.md", "## Locked folder\n- **Symptom:** erişim engellendi");
  lesson("tools.md", "## Codex çıktısında\n- **Symptom:** timeout");
  run(event("edit", "", "first", "Write"));
  assert.match(run(event("edit", "", "ERİŞİM ENGELLENDI", "Write"), true), /Locked folder/);
  run(event("tr", "codex", "first"));
  assert.match(run(event("tr", "codex", "ÇIKTISINDA"), true), /tools.md › Codex çıktısında/);
});

test("four identical commands trigger a reminder and cooldowns still count attempts", t => {
  const { run, file, read, rewind } = notebook(t);
  const cmd = event("cmd", "git   status sample123");
  run(cmd);
  run(event("cmd", "git status different"));
  run(cmd);
  run({ ...cmd, agent_id: "sub" });
  run(cmd);
  const ps = event("cmd", " git\tstatus sample123 ", null, "PowerShell");
  assert.match(run(ps, true), /four times/);
  assert.doesNotMatch(fs.readFileSync(file("cmd"), "utf8"), /git|status|sample123/);
  const other = event("cmd", "node", "different");
  run(other);
  run(other);
  assert.equal(read("cmd").records.length, 7);
  rewind("cmd", 4);
  run(cmd);
  run(other, true);
  rewind("cmd", 27);
  run(cmd);
  run(cmd);
  run(cmd, true);
});

test("old records expire, corrupt state recovers and state stays bounded", t => {
  const { run, file, read, write, rewind, state, env } = notebook(t);
  const a = event("a", "npm", "busy");
  run(a);
  rewind("a", 31);
  run(a);
  assert.equal(read("a").records.length, 1);
  run(a, true);
  rewind("a", 5);
  run(a);
  fs.writeFileSync(file("bad"), "{");
  const bad = event("bad", "node", "oops");
  run(bad);
  run(bad, true);
  const data = read("bad");
  data.records = Array(60).fill(data.records[0]);
  write("bad", data);
  run(bad);
  assert.equal(read("bad").records.length, 60);
  run(event("../unsafe:session", "git"));
  assert.ok(fs.readdirSync(state).some(n => n.includes("unsafe_session")));
  assert.ok(!fs.readdirSync(state).some(n => n.endsWith(".tmp")));
  env.AUDRA_STATE = file("bad");
  run(a);
});

test("ranks up to three headings by title and symptom, skipping large files and common words", t => {
  const { run, lesson } = notebook(t);
  lesson("large.md", "## Extra\n- **Symptom:** ENOENT alpha beta gamma delta\n" + "x".repeat(205000));
  lesson("test.md", [
    "## One\n- **Symptom:** alpha error failed code file\n- **Cause:** beta gamma",
    "## Code\n- **Symptom:** ENOENT", "## Two\n- **Symptom:** alpha beta",
    "## Three\n- **Symptom:** alpha beta gamma", "## Four\n- **Symptom:** alpha beta gamma delta",
  ].join("\n"));
  run(event("rank", "git", "x"));
  const ranked = run(event("rank", "git", "ENOENT alpha beta gamma delta error failed code file"), true);
  assert.match(ranked, /› Four; test.md › Three; test.md › Code\./);
  assert.doesNotMatch(ranked, /Extra|One|Two/);
  run(event("common", "git", "first"));
  assert.doesNotMatch(run(event("common", "git", "alpha error failed code file"), true), /Related lessons/);
  run(event("code", "git", "first"));
  assert.match(run(event("code", "git", "ENOENT"), true), /test.md › Code/);
});
