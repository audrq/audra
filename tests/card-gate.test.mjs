import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { root } from "./helpers.mjs";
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
  'bash -c "claude -p x"', 'zsh -c "codex exec x"', 'powershell -Command "agy -p x"', 'cmd /c "codex exec x"',
  'echo "$(agy -p x)"', 'agy -p "Review only, do not edit."', 'commandcode -p "Read-only review"',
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
    "claude plugin validate .", "claude -h -p x", 'claude -p "/usage"', "claude --print /usage",
    'claude -p "/usage" 2>&1 | head -12', 'claude -p "/usage" > out.txt 2>/dev/null </dev/null',
    "claude -p -- /usage", 'bash -c \'claude -p "/usage"\'', "agy models", "git status", 'echo "claude -p x"']) {
    assert.equal(bash(command), undefined, command);
  }
  assert.match(bash('claude -p "/usage and fix"'), /\/audra:introduce/);
  assert.match(bash('claude -p "/usage" "extra"'), /\/audra:introduce/);
  assert.match(bash('claude -p "/usage" < task.md'), /\/audra:introduce/);
  assert.match(bash('claude -p "fix it" 2>&1'), /\/audra:introduce/);
  assert.match(bash("echo fix | claude -p"), /\/audra:introduce/);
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

const script = path.join(root, "scripts", "project-card.mjs");
const slash = file => file.replace(/\\/g, "/");
const windows = { skip: process.platform !== "win32" };

// A project with a card, and a brief that carries it in a folder outside the project.
function carded(t, ...parts) {
  const f = gate(t);
  f.introduce(f.project);
  const task = path.join(f.dir, "task.md");
  fs.writeFileSync(task, "Fix it.\n");
  const brief = path.join(f.dir, ...parts);
  fs.mkdirSync(path.dirname(brief), { recursive: true });
  const result = f.run("brief", "--cwd", f.project, "--brief", task, "--out", brief);
  assert.equal(result.status, 0, result.stderr);
  return { ...f, brief };
}

test("Git Bash /tmp briefs are found on Windows", windows, t => {
  const { bash, env } = carded(t, "temp", "from tmp.md");
  assert.ok(fs.existsSync(path.join(env.TEMP, "from tmp.md")));
  assert.equal(bash("codex exec - < '/tmp/from tmp.md'"), undefined);
  assert.match(bash("codex exec - < /tmp/none.md"), /Add the project card/);
});

test("a quoted path with spaces inside a quoted substitution is found", t => {
  const { bash, brief } = carded(t, "my briefs", "with card.md");
  for (const command of [`agy -p "$(cat "${slash(brief)}")"`,
    'cd .. && commandcode -p "$(cat "my briefs/with card.md")"']) {
    assert.equal(bash(command), undefined, command);
  }
});

test("a brief written and handed over in the same command passes", t => {
  const { bash, call, project, introduce } = gate(t);
  introduce(project);
  const make = `node "${script}" brief --cwd . --brief ../task.md --out`;
  assert.equal(bash(`${make} ../b.md && codex exec -s workspace-write - < ../b.md`), undefined);
  assert.equal(bash(`${make} "../my b.md" && agy -p "$(cat "../my b.md")"`), undefined);
  assert.equal(call("PowerShell", { command: `${make} ../b.md; Get-Content ../b.md | codex exec -` }), undefined);
  for (const command of [`${make} ../b.md && codex exec x`, `codex exec - < ../b.md && ${make} ../b.md`,
    `${make} ../b.md && codex exec - < ../task-b.md`, `node "${script}" status --cwd . && codex exec x`]) {
    assert.match(bash(command), /Add the project card/, command);
  }
});

test("a file inside the project doesn't count as an attached card", t => {
  const { bash, project, introduce } = gate(t);
  introduce(project);
  fs.writeFileSync(path.join(project, "notes.md"), "## Project card\n");
  assert.match(bash('codex exec -s workspace-write "refactor notes.md"'), /Add the project card/);
});

test("Git Bash card paths are accepted in an Agent prompt", windows, t => {
  const { call, project, introduce } = gate(t);
  const card = slash(introduce(project)).replace(/^([a-z]):/i, (_, drive) => "/" + drive.toLowerCase());
  assert.equal(call("Agent", { prompt: "Read " + card + " first." }), undefined);
});

test("a resumed agent doesn't need the card again", t => {
  const { call } = gate(t);
  assert.equal(call("Agent", { resume: "agent-1", prompt: "Continue." }), undefined);
});

test("folder changes stay in their shell", t => {
  const { bash, plain, project, dir } = gate(t);
  const out = slash(plain("loose"));
  for (const command of [`(cd "${out}" && ls) && codex exec x`, `pushd "${out}" && popd && codex exec x`,
    `Push-Location "${out}"; Pop-Location; codex exec x`, `echo "$(agy -p x)" && cd "${out}"`,
    `x=$(cd "${out}" && pwd); codex exec x`, `bash -c "cd '${out}'" && codex exec x`, "claude -p -- -h"]) {
    assert.match(bash(command) ?? "", /introduce/, command);
  }
  assert.equal(bash(`(cd "${project}" && ls) && codex exec x`, { cwd: out }), undefined);
  assert.match(bash("powershell -Command cd 'work tree' ';' codex exec x", { cwd: dir }) ?? "", /introduce/);
  assert.match(bash('cmd /c codex exec -C "work tree" x', { cwd: dir }) ?? "", /introduce/);
});

test("a folder the hook can't work out passes", t => {
  const { bash, plain, env } = gate(t);
  const out = slash(plain("loose"));
  env.HOME = env.USERPROFILE = out;
  for (const command of ["cd && codex exec x", 'cd "$DIR" && codex exec x', "cd - && codex exec x",
    'codex exec -C "$DIR" x', `env -C "${out}" codex exec x`, `env --chdir="${out}" codex exec x`,
    `start /d "${out}" codex exec x`, `pwsh -WorkingDirectory "${out}" -Command "codex exec x"`]) {
    assert.equal(bash(command), undefined, command);
  }
  assert.match(bash("env FOO=1 bash -c 'codex exec x'"), /introduce/);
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
