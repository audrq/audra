import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { projects } from "./project-helpers.mjs";

function gate(t, config = {}) {
  const f = projects(t);
  f.configure(config);
  const dir = f.repo("work tree");
  function run(tool_name, tool_input, extra = {}) {
    const result = f.invoke("card-gate", {
      hook_event_name: "PreToolUse", tool_name, tool_input, cwd: dir, ...extra,
    });
    if (result === undefined) return;
    assert.equal(result.permissionDecision, "deny");
    return result.permissionDecisionReason;
  }
  const bash = (command, extra) => run("Bash", { command }, extra);
  return { ...f, project: dir, call: run, bash };
}

const writing = [
  "codex exec x", 'codex -m X "fix it"', "codex exec -s workspace-write x", "npx -y @openai/codex@latest exec x",
  'agy -p "x"', "commandcode -p x", "cmdc --yolo x", 'claude -p "x"', "claude --print x",
  'bash -c "claude -p x"', 'powershell -Command "agy -p x"', 'cmd /c "codex exec x"', 'echo "$(agy -p x)"',
];

test("a project without a card blocks writing delegations", t => {
  const { call, bash } = gate(t);
  for (const subagent_type of [undefined, "general-purpose", "fork"]) {
    assert.match(call("Agent", { subagent_type, prompt: "x" }), /\/audra:introduce/);
  }
  for (const command of writing) assert.match(bash(command), /\/audra:introduce/, command);
  assert.match(call("PowerShell", { command: "codex exec x" }), /\/audra:introduce/);
});

test("read-only work, ordinary commands and subagent calls pass", t => {
  const { call, bash } = gate(t);
  for (const subagent_type of ["Explore", "Plan", "claude-code-guide", "statusline-setup", "web-fetch"]) {
    assert.equal(call("Agent", { subagent_type }), undefined);
  }
  for (const command of ["codex exec -s read-only x", "codex --sandbox=read-only exec x", "codex review",
    "codex exec review x", "codex exec resume --last x", "codex resume", "codex exec --help", "claude --version",
    "claude plugin validate .", "claude -h -p x", "agy models", "git status", 'echo "claude -p x"']) {
    assert.equal(bash(command), undefined, command);
  }
  assert.equal(call("Agent", {}, { agent_id: "sub" }), undefined);
  assert.equal(bash("codex exec x", { agent_id: "sub" }), undefined);
});

test("folders outside Git pass, and the command's target folder decides", t => {
  const { bash, call, plain, repo, introduce, project } = gate(t);
  const outside = plain("loose notes");
  assert.equal(call("Agent", {}, { cwd: outside }), undefined);
  assert.equal(bash("codex exec x", { cwd: outside }), undefined);
  assert.equal(bash(`cd "${outside}" && claude -p x`), undefined);
  assert.equal(bash(`codex exec -C "${outside}" x`), undefined);
  assert.match(bash(`cd "${project}" && claude -p x`, { cwd: outside }), /introduce/);
  assert.match(bash(`codex exec --cd "${project}" x`, { cwd: outside }), /introduce/);
  const carded = repo("carded");
  introduce(carded);
  assert.match(bash(`cd "${carded}" && claude -p x`), /Add the project card/);
});

test("with a card, the task has to include it", t => {
  const { call, bash, introduce, run, project, dir, home } = gate(t);
  const card = introduce(project);
  assert.match(call("Agent", { prompt: "Fix it." }), /Put this path in the Agent prompt/);
  assert.match(call("Agent", {}), /Put this path/);
  for (const shown of [card, card.replace(/\\/g, "/")]) {
    assert.equal(call("Agent", { prompt: "Read " + shown + " first. Fix it." }), undefined);
  }

  assert.match(bash("codex exec x"), /brief --cwd/);
  assert.equal(bash('codex exec "## Project card\nfix it"'), undefined);
  assert.equal(bash("codex exec - <<'END'\n## Project card\nfix it\nEND"), undefined);

  const task = path.join(dir, "task.md");
  fs.writeFileSync(task, "Fix it.\n");
  const carded = path.join(dir, "carded brief.md");
  assert.equal(run("brief", "--cwd", project, "--brief", task, "--out", carded).status, 0);
  const slashed = carded.replace(/\\/g, "/");
  for (const command of [`codex exec - < "${slashed}"`, `agy -p "$(cat '${slashed}')"`,
    'cd .. && claude -p "$(cat \'carded brief.md\')"']) {
    assert.equal(bash(command), undefined, command);
  }
  assert.equal(call("PowerShell", { command: `Get-Content -Raw "${carded}" | codex exec -` }), undefined);
  assert.match(bash(`codex exec - < "${task.replace(/\\/g, "/")}"`), /Add the project card/);
  assert.match(bash('codex exec - < "$BRIEF"'), /variable path/);
  assert.ok(card.startsWith(home));
});

test("config without the switch, switched off, missing or broken leaves calls alone", t => {
  const { call, bash, configure, home } = gate(t);
  assert.match(call("Agent", {}), /introduce/);
  for (const config of [{ projectCards: false }, { projectCards: undefined }, { projectCards: "true" }, "{"]) {
    configure(config);
    assert.equal(call("Agent", {}), undefined);
    assert.equal(bash("codex exec x"), undefined);
  }
  fs.rmSync(path.join(home, "config.json"));
  assert.equal(call("Agent", {}), undefined);
});

test("malformed events and unreadable repositories pass", t => {
  const { invoke, call, bash, plain } = gate(t);
  for (const raw of ["{", "null", "[]", "", "{}"]) assert.equal(invoke("card-gate", raw), undefined);
  for (const extra of [{ cwd: undefined }, { cwd: 4 }, { cwd: "missing folder" }, { hook_event_name: "PostToolUse" }]) {
    assert.equal(call("Agent", {}, extra), undefined);
  }
  assert.equal(call("Agent", null), undefined);
  assert.equal(call("Read", {}), undefined);
  assert.equal(bash(42), undefined);
  const broken = plain("broken");
  fs.writeFileSync(path.join(broken, ".git"), "not a repository\n");
  assert.equal(call("Agent", {}, { cwd: broken }), undefined);
});
