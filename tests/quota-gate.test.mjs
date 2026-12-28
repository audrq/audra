import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fixture, root } from "./helpers.mjs";

const quotaScript = path.join(root, "scripts", "quota.mjs");

function gate(t, config = {}) {
  const f = fixture(t);
  f.configure(config);
  function run(tool_name, tool_input, extra = {}) {
    const result = f.invoke("quota-gate", {
      hook_event_name: "PreToolUse",
      session_id: "sess-1",
      tool_name,
      tool_input,
      ...extra,
    });
    if (result === undefined) return;
    assert.equal(result.hookEventName, "PreToolUse");
    assert.equal(result.permissionDecision, "deny");
    return result.permissionDecisionReason;
  }
  const bash = (command, extra) => run("Bash", { command }, extra);
  return { ...f, run, bash };
}

test("denies Agent and delegations until quota.mjs runs, with the real quoted script path", t => {
  const { run, bash, state } = gate(t);
  const reason = run("Agent", { model: "sonnet", prompt: "Fix it." });
  assert.ok(reason.includes(`"${quotaScript}"`), reason);
  assert.ok(!fs.existsSync(state));

  for (const command of [
    "codex exec x",
    'agy -p "x"',
    "commandcode -p x",
    "cmdc --yolo x",
    'claude -p "fix it"',
    'bash -c "codex exec x"',
    'powershell -Command "agy -p x"',
  ]) {
    const denied = bash(command);
    assert.ok(denied?.includes(`"${quotaScript}"`), command);
  }
  assert.ok(run("PowerShell", { command: "codex exec x" }).includes(`"${quotaScript}"`));
});

test("exempts built-in helper agents, subagents and non-delegating commands", t => {
  const { run, bash, state } = gate(t);
  for (const subagent_type of ["web-fetch", "claude-code-guide", "statusline-setup"]) {
    assert.equal(run("Agent", { subagent_type }), undefined, subagent_type);
  }
  assert.equal(run("Agent", { model: "sonnet" }, { agent_id: "sub" }), undefined);
  assert.equal(bash("codex exec x", { agent_id: "sub" }), undefined);
  for (const command of [
    "git status",
    "agy usage",
    "agy models",
    "codex login",
    "commandcode status",
    'claude -p "/usage"',
    "claude --print /usage",
    "claude -p -- /usage",
  ]) {
    assert.equal(bash(command), undefined, command);
  }
  assert.ok(!fs.existsSync(state));
});

test("running quota.mjs records a stamp and unblocks delegations for 30 minutes", t => {
  const { run, bash, state } = gate(t);
  assert.equal(bash(`node "${quotaScript}"`), undefined);
  const files = fs.readdirSync(state).filter(name => name.endsWith(".quota"));
  assert.equal(files.length, 1);

  assert.equal(run("Agent", { model: "sonnet" }), undefined);
  assert.equal(bash("codex exec x"), undefined);
  assert.equal(bash('agy -p "x"'), undefined);
  assert.equal(bash('claude -p "fix it"'), undefined);
  // Another session still needs its own check.
  assert.ok(run("Agent", { model: "sonnet" }, { session_id: "sess-2" }));

  // Expire the stamp past 30 minutes.
  const stampFile = path.join(state, files[0]);
  fs.writeFileSync(stampFile, JSON.stringify({ checkedAt: Date.now() - 31 * 60_000 }));
  assert.ok(run("Agent", { model: "sonnet" }));

  // Running with --json or shell redirections also stamps.
  assert.equal(bash(`node "${quotaScript}" --json 2>&1`), undefined);
  assert.equal(run("Agent", { model: "sonnet" }), undefined);
});

test("non-executing quota.mjs invocations do not stamp", t => {
  const { run, bash, state } = gate(t);
  for (const command of [
    `node "${quotaScript}" --help`,
    `node "${quotaScript}" -h`,
    `node --check "${quotaScript}"`,
    `node -e "console.log('quota.mjs')"`,
    `node "${quotaScript}" --bogus`,
  ]) {
    assert.equal(bash(command), undefined, command);
  }
  assert.ok(!fs.existsSync(state));
  assert.ok(run("Agent", { model: "sonnet" }));
});

test("combined quota.mjs and delegation is denied without writing a stamp", t => {
  const { run, bash, state } = gate(t);
  for (const command of [
    `node "${quotaScript}" && codex exec x`,
    `node "${quotaScript}"; agy -p "x"`,
    `codex exec "$(node "${quotaScript}")"`,
    `node "${quotaScript}" && claude -p "fix it"`,
  ]) {
    const reason = bash(command);
    assert.ok(reason?.includes(`"${quotaScript}"`), command);
    assert.match(reason, /same command|on its own/i);
  }
  assert.ok(!fs.existsSync(state));
  assert.ok(run("Agent", { model: "sonnet" }));
});

test("cleans up only stale .quota files and leaves other hooks' state alone", t => {
  const { bash, state } = gate(t);
  fs.mkdirSync(state, { recursive: true });
  const old = new Date(Date.now() - 25 * 60 * 60_000);
  const staleQuota = path.join(state, "0123456789abcdef01234567.quota");
  const titleFile = path.join(state, "0123456789abcdef01234567.title");
  const lessonFile = path.join(state, "0123456789abcdef01234567.json");
  const otherFile = path.join(state, "keep.txt");
  for (const file of [staleQuota, titleFile, lessonFile, otherFile]) {
    fs.writeFileSync(file, "{}");
    fs.utimesSync(file, old, old);
  }

  assert.equal(bash(`node "${quotaScript}"`), undefined);
  assert.equal(fs.existsSync(staleQuota), false);
  assert.equal(fs.existsSync(titleFile), true);
  assert.equal(fs.existsSync(lessonFile), true);
  assert.equal(fs.existsSync(otherFile), true);
});

test("config off, missing, invalid or malformed events stay silent with no state", t => {
  const { run, bash, configure, invoke, home, state, env } = gate(t);
  for (const config of [{ quotaCheck: false }, { quotaCheck: undefined }, { quotaCheck: "true" }, "{"]) {
    configure(config);
    assert.equal(run("Agent", { model: "sonnet" }), undefined);
    assert.equal(bash(`node "${quotaScript}"`), undefined);
  }
  fs.rmSync(path.join(home, "config.json"));
  assert.equal(run("Agent", { model: "sonnet" }), undefined);
  assert.ok(!fs.existsSync(state));

  configure();
  for (const raw of ["{", "null", "[]", "", "{}"]) assert.equal(invoke("quota-gate", raw), undefined);
  assert.equal(run("Agent", {}, { session_id: " " }), undefined);
  assert.equal(run("Agent", {}, { hook_event_name: "PostToolUse" }), undefined);
  assert.equal(run("Read", {}), undefined);

  // Unwritable state dir path fails silently without blocking.
  const blocker = path.join(home, "not-a-dir");
  fs.writeFileSync(blocker, "x");
  env.AUDRA_STATE = blocker;
  assert.equal(bash(`node "${quotaScript}"`), undefined);
});
