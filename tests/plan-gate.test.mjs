import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { audraLoaded, isClaudePrint, isDelegation } from "../hooks/plan-gate.mjs";
import { fixture } from "./helpers.mjs";

test("recognizes delegation across shells, wrappers and command substitutions", () => {
  for (const command of [
    'agy -p "x" --model m', '& "$env:LOCALAPPDATA\\agy\\bin\\agy.exe" -p "x"',
    'cd /tmp && commandcode -p "x"', '$r = & agy --print "x"', '$r=& agy -p "x"',
    'FOO=1 timeout 300 agy -p "$(cat brief.md)"', 'echo hi | cmdc -p x', 'out=$(agy -p x)',
    '"$LOCALAPPDATA/agy/bin/agy.exe" -p "$(cat brief.md)" --model m > out.txt 2>err.txt </dev/null; echo "exit $?"',
    "cat > b.md <<'END'\nit's a \"test\nEND\nagy -p x", 'powershell -NoProfile -Command "agy -p x"',
    'cmd /c "agy -p x"', 'echo "$(agy -p x)"', 'export PATH="$PATH:/c/x"\nagy \\\n -p x',
    '$env:Path = "a"; commandcode --yolo x', 'agy `\r\n -p x', 'if true; then agy -p x; fi',
    "$b = @'\nit's\n'@\nagy -p $b", '& "$env:APPDATA\\npm\\commandcode.cmd" -p x -m y',
    '(agy -p x) &', 'codex exec "fix it"', 'codex e x', 'codex review --uncommitted',
    'codex exec resume --last x', 'codex exec fork x', 'codex exec review x',
    'codex -m X -c a=b exec x', 'codex --model=X exec', 'codex "fix it"', 'codex -m X "fix it"',
    'codex exec "review the --help output"', 'codex "use -h here"',
    'codex.cmd exec', 'codex.ps1 e x', '/usr/bin/codex review', '& "C:\\Program Files\\codex.exe" exec',
    'npx @openai/codex exec', 'npx -y @openai/codex@latest exec',
    'timeout 30 env A=1 nohup codex exec x', 'bash -c "codex e x"',
    'powershell -Command "codex review"', 'cmd /c codex exec x',
    'out=$(codex exec x)', 'echo "$(codex e x)"', 'cat brief.md | codex exec -',
    'cat <<< "test"\ncommandcode --prompt=test', 'zsh -c "codex exec x"', "/bin/zsh -lc 'agy -p x'",
  ]) assert.equal(isDelegation(command), true, command);
});

test("ignores CLI discovery, help, shell data and mentions in other commands", () => {
  const subcommands = "login logout mcp plugin features doctor update completion sandbox debug resume fork archive delete unarchive queue agents app app-server migrate-rollouts migrate-nfs-db remote-control exec-server help";
  const flags = "-c --config --enable --disable --remote --remote-auth-token-env --env -i --image -m --model --local-provider -p --profile -s --sandbox -C --cd --add-dir -a --ask-for-approval";
  for (const command of [
    'agy models', 'agy usage', 'commandcode --list-models', 'commandcode status',
    'grep -n "agy -p" file', 'echo "agy -p test"', 'git commit -m "support agy -p"',
    'node "agy-delegate/scripts/relay.mjs" --brief b.md', 'node --check test.mjs',
    'mkdir -p agy', "cat > x.md <<'END'\nagy -p x\nEND", "git commit -m @'\nagy -p x\n'@",
    'cmd /c dir', 'agy --help', '# agy -p x', 'ls 2>&1 | grep agy', "rg 'agy -p' | head", '',
    "git commit -m \"$(cat <<'END'\nagy -p x\nEND\n)\"", 'cp -p agy b',
    'codex', 'codex --search', 'codex --model=X', 'codex -m X -c a=b', 'codex --model=X login',
    'codex -h', 'codex exec --help', 'codex -V', 'codex review --version', 'npx -y @openai/codex@latest login',
    'npm install -g @openai/codex', 'echo "codex exec"', 'grep codex exec file', 'which codex',
    'claude -p "/usage"', 'claude --print /usage', 'claude -p -- "/usage"', 'claude -p "fix it"',
    ...subcommands.split(" ").map(x => "codex " + x + " exec"),
    ...flags.split(" ").map(x => "codex " + x + " X resume"),
  ]) assert.equal(isDelegation(command), false, command);

  for (const args of [["-p", "/usage"], ["--print", "/usage"], ["-p", "--", "/usage"], ["/usage", "-p"],
    ["-h", "-p", "fix"], ["--version"]]) {
    assert.equal(isClaudePrint(args), false, args.join(" "));
  }
  for (const args of [["-p", "fix"], ["--print", "fix"], ["-p"], ["-p", "/usage now"],
    ["-p", "/usage", "extra"], ["-p", "--", "-h"]]) {
    assert.equal(isClaudePrint(args), true, args.join(" "));
  }
});

const lines = (...entries) => entries.map(x => JSON.stringify(x)).join("\n");
const skill = (skill = "audra:plan") => ({
  type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill } }] },
});
const boundary = { type: "system", subtype: "compact_boundary" };
const user = content => ({ type: "user", message: { content } });

test("only the main session's plan after the latest compaction counts", () => {
  for (const name of ["audra:plan", "audra-plan"]) {
    const tag = "<command-name>/" + name + "</command-name>";
    assert.ok(audraLoaded("\uFEFF" + lines(skill(name))));
    assert.ok(audraLoaded(lines(user("<command-message>" + name + "</command-message>\n" + tag))));
    assert.ok(audraLoaded(lines(user([{ type: "text", text: tag }]))));
    assert.ok(!audraLoaded(lines(user("Summary: " + tag))));
    assert.ok(!audraLoaded(lines(user(tag), boundary)));
  }
  assert.ok(!audraLoaded(""));
  assert.ok(!audraLoaded(lines(skill("audra"), skill("audra:lessons"))));
  assert.ok(!audraLoaded(lines(skill(), boundary)));
  assert.ok(audraLoaded("audra{\n" + lines(boundary, skill())));
  assert.ok(!audraLoaded(lines({ ...skill(), isSidechain: true })));
  assert.ok(!audraLoaded(lines({ ...skill(), type: "api-request-blob" })));
});

function gate(t, config = {}) {
  const { dir, configure, invoke } = fixture(t);
  configure(config);
  const path = join(dir, "session.jsonl");
  const transcript = (...entries) => writeFileSync(path, lines(...entries));
  transcript(boundary);
  function run(tool_name, tool_input, extra = {}) {
    const event = { hook_event_name: "PreToolUse", tool_name, tool_input, transcript_path: path, ...extra };
    const result = invoke("plan-gate", event);
    if (result === undefined) return;
    assert.equal(result.hookEventName, "PreToolUse");
    assert.equal(result.permissionDecision, "deny");
    return result.permissionDecisionReason;
  }
  return { run, transcript, raw: data => invoke("plan-gate", data) };
}

test("gate applies only to delegations and allows unreadable transcripts", t => {
  const { run, transcript, raw } = gate(t, { requireAgentModel: false });
  const agent = { model: "haiku" };
  assert.match(run("Agent", agent), /audra:plan/);
  assert.match(run("PowerShell", { command: "agy -p x" }), /audra:plan/);
  assert.match(run("Bash", { command: "codex exec x" }), /audra:plan/);
  assert.equal(run("Bash", { command: "ls" }), undefined);
  assert.equal(run("Bash", { command: "agy -p x" }, { agent_id: "sub" }), undefined);
  assert.equal(run("Agent", {}, { transcript_path: "missing" }), undefined);
  assert.equal(run("Agent", {}, { transcript_path: null }), undefined);
  assert.equal(run("Agent", {}, { hook_event_name: "UserPromptSubmit" }), undefined);
  assert.equal(raw("{"), undefined);
  assert.equal(raw(""), undefined);
  transcript(skill());
  assert.equal(run("Agent", {}), undefined);
  assert.equal(run("Bash", { command: "agy -p x" }), undefined);
  assert.equal(run("PowerShell", { command: "codex review" }), undefined);
});

test("model requirement works independently of planning", t => {
  const { run } = gate(t, { planGate: false });
  for (const model of [undefined, null, " ", 42]) assert.match(run("Agent", { model }), /model/);
  assert.match(run("Agent", { model: "opus", subagent_type: "fork" }), /fork/);
  assert.equal(run("Agent", { model: "sonnet" }), undefined);
  assert.equal(run("Bash", { command: "codex exec x" }), undefined);
});

test("Sonnet and Haiku are capped at medium effort when the model check is on", t => {
  const { run } = gate(t, { planGate: false });
  for (const input of [
    { model: "sonnet", effort: "high" },
    { model: "claude-haiku-4-5-20251001", effort: "max" },
    { model: "Sonnet", effort: " xhigh " },
  ]) assert.match(run("Agent", input), /medium effort at most/);
  for (const input of [
    { model: "sonnet", effort: "medium" },
    { model: "haiku", effort: "low" },
    { model: "opus", effort: "high" },
    { model: "sonnet" },
  ]) assert.equal(run("Agent", input), undefined);

  const off = gate(t, { planGate: false, requireAgentModel: false });
  assert.equal(off.run("Agent", { model: "sonnet", effort: "high" }), undefined);
});

test("built-in helpers and subagents are exempt, a plan alone cannot satisfy the model check", t => {
  const { run, transcript, raw } = gate(t);
  for (const subagent_type of ["web-fetch", "claude-code-guide"]) {
    assert.equal(run("Agent", { subagent_type }), undefined);
  }
  assert.equal(run("Agent", {}, { agent_id: "sub" }), undefined);
  transcript(skill());
  assert.match(run("Agent", {}), /model/);
  const event = { hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: {} };
  assert.equal(raw("\uFEFF" + JSON.stringify(event)).permissionDecision, "deny");
});
