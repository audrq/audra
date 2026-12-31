import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  agyBin,
  claudeBin,
  claudeEnv,
  formatReport,
  parseAgyOutput,
  parseArgs,
  parseClaudeOutput,
  parseClaudeReset,
  parseCodexRecord,
  readCodexQuota,
  readQuotas,
} from "../scripts/quota.mjs";
import { fixture, root } from "./helpers.mjs";

const script = path.join(root, "scripts", "quota.mjs");

test("parses CLI flags and rejects unknown arguments", () => {
  assert.deepEqual(parseArgs([]), { json: false, help: false });
  assert.deepEqual(parseArgs(["--json"]), { json: true, help: false });
  assert.deepEqual(parseArgs(["-h"]), { json: false, help: true });
  assert.deepEqual(parseArgs(["--help"]), { json: false, help: true });
  assert.throws(() => parseArgs(["--bad"]), { code: 2 });
  const bad = spawnSync(process.execPath, [script, "--unknown"], { encoding: "utf8", timeout: 10000 });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Usage:/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8", timeout: 10000 });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--json/);
});

test("parses Claude reset timestamps across relative, clock and date forms", () => {
  const now = new Date("2026-12-28T20:20:00Z");
  assert.equal(parseClaudeReset("in 2h 30m", now), "2026-12-28T22:50:00.000Z");
  assert.equal(parseClaudeReset("in 45m", now), "2026-12-28T21:05:00.000Z");
  assert.equal(parseClaudeReset("2:30am (UTC)", now), "2026-12-29T02:30:00.000Z");
  assert.equal(parseClaudeReset("22:00 (UTC)", now), "2026-12-28T22:00:00.000Z");
  assert.equal(parseClaudeReset("Jan 2, 2pm (UTC)", now), "2027-01-02T14:00:00.000Z");
  assert.equal(parseClaudeReset("Jan 2 at 14:00 (UTC)", now), "2027-01-02T14:00:00.000Z");
  assert.equal(parseClaudeReset("bad text", now), null);
  assert.equal(parseClaudeReset("", now), null);
});

test("parses Claude usage output, clamps values, sets LOW flags and drops private details", () => {
  const now = new Date("2026-12-28T20:20:00Z");
  const email = "person" + "@example.com";
  const raw = [
    "\x1b[1mCurrent session: 41% used · resets 2:30am (UTC)\x1b[0m",
    "Current week (all models): 74% used · resets Jan 2, 2pm (UTC)",
    "Current week (Sonnet only): 20% used · resets Jan 2, 2pm (UTC)",
    `Current week (${email}): 10% used · resets Jan 2, 2pm (UTC)`,
    "What's contributing to your usage:",
    "Current session: 99% used · resets 1:00am (UTC)",
    `Signed in as ${email}`,
  ].join("\n");

  const parsed = parseClaudeOutput(raw, now);
  assert.equal(parsed.status, "ok");
  assert.equal(parsed.low, false);
  assert.deepEqual(parsed.fiveHour, { remaining: 59, resetsAt: "2026-12-29T02:30:00.000Z", low: false });
  assert.deepEqual(parsed.weekly, { remaining: 26, resetsAt: "2027-01-02T14:00:00.000Z", low: false });
  assert.deepEqual(parsed.models, [
    { name: "Sonnet", remaining: 80, resetsAt: "2027-01-02T14:00:00.000Z", low: false },
  ]);

  const edgeOk = parseClaudeOutput("Current session: 85% used\nCurrent week: 90% used", now);
  assert.equal(edgeOk.fiveHour.remaining, 15);
  assert.equal(edgeOk.fiveHour.low, false);
  assert.equal(edgeOk.weekly.remaining, 10);
  assert.equal(edgeOk.weekly.low, false);
  assert.equal(edgeOk.low, false);

  const lowFive = parseClaudeOutput("Current session: 86% used\nCurrent week: 50% used", now);
  assert.equal(lowFive.fiveHour.remaining, 14);
  assert.equal(lowFive.fiveHour.low, true);
  assert.equal(lowFive.low, true);

  const lowWeek = parseClaudeOutput("Current session: 20% used\nCurrent week: 91% used", now);
  assert.equal(lowWeek.weekly.remaining, 9);
  assert.equal(lowWeek.weekly.low, true);
  assert.equal(lowWeek.low, true);

  assert.equal(parseClaudeOutput("nothing useful", now).status, "unavailable");
});

test("parses Antigravity tab-separated output for Gemini and Claude/GPT groups", () => {
  const email = "person" + "@example.com";
  const raw = [
    `Account\t${email}`,
    "Group\tWindow\tRemaining\tResets",
    "\x1b[32mGemini\tFive Hour\t80%\t2026-12-29T02:30:00Z\x1b[0m",
    "Gemini\tWeekly\t9%\t2027-01-02T14:00:00Z",
    "Claude / GPT\t5h\t65%\t2026-12-29T03:00:00Z",
    "Claude / GPT\tWeekly\t50%\t2027-01-03T10:00:00Z",
  ].join("\n");

  const parsed = parseAgyOutput(raw);
  assert.equal(parsed.agyGemini.status, "ok");
  assert.equal(parsed.agyGemini.fiveHour.remaining, 80);
  assert.equal(parsed.agyGemini.weekly.remaining, 9);
  assert.equal(parsed.agyGemini.low, true);
  assert.equal(parsed.agyClaudeGpt.status, "ok");
  assert.equal(parsed.agyClaudeGpt.fiveHour.remaining, 65);
  assert.equal(parsed.agyClaudeGpt.weekly.remaining, 50);
  assert.equal(parsed.agyClaudeGpt.low, false);

  const empty = parseAgyOutput("no valid rows");
  assert.equal(empty.agyGemini.status, "unavailable");
  assert.equal(empty.agyClaudeGpt.status, "unavailable");
});

test("reads Codex newest session JSONL without leaking session content and rejects stale records", t => {
  const { dir } = fixture(t);
  const now = new Date("2026-12-28T20:20:00Z");
  const sessions = path.join(dir, "codex", "sessions");
  const oldDir = path.join(sessions, "2026", "12", "27");
  const newDir = path.join(sessions, "2026", "12", "28");
  fs.mkdirSync(oldDir, { recursive: true });
  fs.mkdirSync(newDir, { recursive: true });

  const oldFile = path.join(oldDir, "old.jsonl");
  const newFile = path.join(newDir, "latest.jsonl");
  fs.writeFileSync(oldFile, JSON.stringify({
    timestamp: "2026-12-27T10:00:00Z",
    payload: { rate_limits: { primary: { used_percent: 90, resets_at: 1800000000, window_minutes: 300 } } },
  }) + "\n");
  fs.writeFileSync(newFile, [
    JSON.stringify({ type: "message", text: "TOP_SECRET_SESSION_CONTENT" }),
    "not json",
    JSON.stringify({
      timestamp: "2026-12-28T20:10:00Z",
      payload: {
        rate_limits: {
          primary: { used_percent: 25, resets_at: Math.floor(Date.parse("2026-12-29T01:00:00Z") / 1000), window_minutes: 300 },
          secondary: { used_percent: 40, resets_at: Math.floor(Date.parse("2027-01-02T14:00:00Z") / 1000), window_minutes: 10080 },
        },
      },
    }),
  ].join("\n"));
  const older = new Date("2026-12-27T10:00:00Z");
  const newer = new Date("2026-12-28T20:10:00Z");
  fs.utimesSync(oldFile, older, older);
  fs.utimesSync(newFile, newer, newer);

  const codex = readCodexQuota(sessions, now);
  assert.equal(codex.status, "ok");
  assert.equal(codex.fiveHour.remaining, 75);
  assert.equal(codex.weekly.remaining, 60);
  assert.equal(codex.recordedAt, "2026-12-28T20:10:00.000Z");
  assert.doesNotMatch(JSON.stringify(codex), /TOP_SECRET_SESSION_CONTENT/);

  const stale = parseCodexRecord(JSON.stringify({
    timestamp: "2026-12-20T10:00:00Z",
    payload: {
      rate_limits: {
        primary: { used_percent: 20, resets_at: Math.floor(Date.parse("2026-12-20T15:00:00Z") / 1000), window_minutes: 300 },
      },
    },
  }), { now });
  assert.equal(stale.status, "unavailable");
  assert.equal(stale.reason, "stale record");

  assert.equal(readCodexQuota(path.join(dir, "missing"), now).status, "unavailable");
});

test("formats readable report with expected headings, resets, LOW marker and unavailable lines", () => {
  const now = new Date("2026-12-28T20:20:00Z");
  const report = formatReport({
    checkedAt: now.toISOString(),
    tools: {
      claude: {
        status: "ok",
        reason: null,
        fiveHour: { remaining: 59, resetsAt: "2026-12-28T23:30:00Z", low: false },
        weekly: { remaining: 26, resetsAt: "2027-01-02T11:00:00Z", low: false },
        models: [],
        low: false,
      },
      agyGemini: {
        status: "ok",
        reason: null,
        fiveHour: { remaining: 10, resetsAt: "2026-12-28T22:00:00Z", low: true },
        weekly: { remaining: 60, resetsAt: "2027-01-02T11:00:00Z", low: false },
        low: true,
      },
      agyClaudeGpt: { status: "unavailable", reason: null, fiveHour: null, weekly: null, low: false },
      codex: { status: "unavailable", reason: null, recordedAt: null, fiveHour: null, weekly: null, low: false },
      commandcode: { status: "unavailable", reason: null, fiveHour: null, weekly: null, low: false },
    },
  }, { now, timeZone: "Europe/Istanbul" });

  assert.equal(report, [
    "Quota remaining at 23:20",
    "Claude: 5-hour 59% (resets 02:30), weekly 26% (Jan 2, 14:00)",
    "Antigravity (Gemini): 5-hour 10% (resets 01:00), weekly 60% (Jan 2, 14:00) LOW",
    "Antigravity (Claude and GPT): unavailable",
    "Codex: unavailable",
    "Command Code: unavailable",
  ].join("\n"));
});

test("strips nested Claude session variables while preserving config and auth variables", () => {
  const env = claudeEnv({
    CLAUDECODE: "1",
    CLAUDE_CODE_ENTRYPOINT: "cli",
    CLAUDE_CODE_SESSION_ID: "sess-1",
    CLAUDE_CODE_PARENT_SESSION_ID: "parent-1",
    CLAUDE_CODE_SSE_PORT: "1234",
    CLAUDE_CODE_AGENT_ID: "agent-1",
    CLAUDE_CONFIG_DIR: "/custom/claude",
    ANTHROPIC_API_KEY: "test-key",
    CLAUDE_CODE_OAUTH_TOKEN: "test-oauth",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_USE_VERTEX: "1",
    PATH: "/usr/bin",
  });
  for (const key of [
    "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_PARENT_SESSION_ID", "CLAUDE_CODE_SSE_PORT", "CLAUDE_CODE_AGENT_ID",
  ]) {
    assert.equal(key in env, false, key);
  }
  assert.equal(env.CLAUDE_CONFIG_DIR, "/custom/claude");
  assert.equal(env.ANTHROPIC_API_KEY, "test-key");
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, "test-oauth");
  assert.equal(env.CLAUDE_CODE_USE_BEDROCK, "1");
  assert.equal(env.CLAUDE_CODE_USE_VERTEX, "1");
});

test("resolves claude executable from AUDRA_CLAUDE_BIN, CLAUDE_CODE_EXECPATH, then PATH", t => {
  const { dir } = fixture(t);
  const execFile = path.join(dir, process.platform === "win32" ? "claude.exe" : "claude-bin");
  fs.writeFileSync(execFile, "bin");
  assert.equal(claudeBin({ AUDRA_CLAUDE_BIN: "/custom/claude", CLAUDE_CODE_EXECPATH: execFile }), "/custom/claude");
  assert.equal(claudeBin({ CLAUDE_CODE_EXECPATH: execFile }), execFile);
  assert.equal(claudeBin({ CLAUDE_CODE_EXECPATH: path.join(dir, "missing"), PATH: "" }), "claude");
  assert.equal(agyBin({ AUDRA_AGY_BIN: "/custom/agy" }), "/custom/agy");

  if (process.platform === "win32") {
    const binDir = path.join(dir, "win bin");
    fs.mkdirSync(binDir);
    fs.writeFileSync(path.join(binDir, "claude"), "#!/bin/sh\n");
    const cmdPath = path.join(binDir, "claude.cmd");
    fs.writeFileSync(cmdPath, "@echo off\r\n");
    assert.equal(claudeBin({ PATH: binDir }), cmdPath);
  }
});

test("readQuotas queries only enabled tools in parallel and tolerates failures", async t => {
  const { dir } = fixture(t);
  const now = new Date("2026-12-28T20:20:00Z");
  const calls = [];
  const fakeRun = async (exe, args) => {
    calls.push({ exe, args });
    if (args[0] === "-p") {
      return { ok: true, stdout: "Current session: 30% used · resets 22:00 (UTC)\n", stderr: "" };
    }
    return { ok: false, stdout: "", stderr: "boom" };
  };

  // Without config: only Claude is queried.
  const onlyClaude = await readQuotas({ config: null, now, run: fakeRun, env: { AUDRA_CLAUDE_BIN: "claude-x" } });
  assert.deepEqual(Object.keys(onlyClaude.tools), ["claude"]);
  assert.equal(onlyClaude.tools.claude.status, "ok");
  assert.equal(onlyClaude.tools.claude.fiveHour.remaining, 70);
  assert.equal(calls.length, 1);

  // With all tools enabled: Claude, agy, codex, commandcode appear; failed agy doesn't break Claude.
  const all = await readQuotas({
    config: { tools: { agy: true, codex: true, commandcode: true } },
    now,
    run: fakeRun,
    codexDir: path.join(dir, "empty-codex"),
    env: { AUDRA_CLAUDE_BIN: "claude-x", AUDRA_AGY_BIN: "agy-x" },
  });
  assert.deepEqual(Object.keys(all.tools), ["claude", "agyGemini", "agyClaudeGpt", "codex", "commandcode"]);
  assert.equal(all.tools.claude.status, "ok");
  assert.equal(all.tools.agyGemini.status, "unavailable");
  assert.equal(all.tools.agyClaudeGpt.status, "unavailable");
  assert.equal(all.tools.codex.status, "unavailable");
  assert.equal(all.tools.commandcode.status, "unavailable");

  // Falls back to stderr when stdout has no valid lines.
  const fromStderr = await readQuotas({
    config: null,
    now,
    run: async () => ({ ok: false, stdout: "noise\n", stderr: "Current session: 20% used\n" }),
    env: { AUDRA_CLAUDE_BIN: "claude-x" },
  });
  assert.equal(fromStderr.tools.claude.status, "ok");
  assert.equal(fromStderr.tools.claude.fiveHour.remaining, 80);

  // Claude is skipped when it's turned off.
  const before = calls.length;
  const noClaude = await readQuotas({ config: { tools: { claude: false, commandcode: true } }, now, run: fakeRun, env: {} });
  assert.deepEqual(Object.keys(noClaude.tools), ["commandcode"]);
  assert.equal(calls.length, before);
});

test("CLI runs real subprocess with tmpdir cwd, clean env, timeout handling and --json output", t => {
  const { dir, env, configure } = fixture(t);
  const binDir = path.join(dir, "fake bin");
  fs.mkdirSync(binDir);
  const logFile = path.join(dir, "child.json");
  const helper = path.join(dir, "fake-claude.mjs");
  fs.writeFileSync(helper, [
    "import fs from 'node:fs';",
    `fs.writeFileSync(${JSON.stringify(logFile)}, JSON.stringify({`,
    "  cwd: process.cwd(),",
    "  args: process.argv.slice(2),",
    "  claudecode: process.env.CLAUDECODE ?? null,",
    "  entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT ?? null,",
    "  sessionId: process.env.CLAUDE_CODE_SESSION_ID ?? null,",
    "  configDir: process.env.CLAUDE_CONFIG_DIR ?? null,",
    "  auth: process.env.ANTHROPIC_API_KEY ?? null,",
    "}));",
    "console.log('Current session: 41% used · resets 2:30am (UTC)');",
    "console.log('Current week (all models): 74% used · resets Jan 2, 2pm (UTC)');",
  ].join("\n"));

  const isWin = process.platform === "win32";
  const fakeClaude = path.join(binDir, isWin ? "claude.cmd" : "claude");
  if (isWin) {
    fs.writeFileSync(fakeClaude, `@echo off\r\n"${process.execPath}" "${helper}" %*\r\n`);
  } else {
    fs.writeFileSync(fakeClaude, `#!/bin/sh\nexec "${process.execPath}" "${helper}" "$@"\n`, { mode: 0o755 });
  }

  configure({ tools: { codex: false, agy: false, commandcode: true } });
  const runEnv = {
    ...env,
    AUDRA_CLAUDE_BIN: fakeClaude,
    CLAUDECODE: "1",
    CLAUDE_CODE_ENTRYPOINT: "cli",
    CLAUDE_CODE_SESSION_ID: "nested-1",
    ANTHROPIC_API_KEY: "keep-me",
  };
  const result = spawnSync(process.execPath, [script, "--json"], {
    cwd: dir, env: runEnv, encoding: "utf8", timeout: 15000,
  });
  assert.equal(result.status, 0, result.stderr);
  const json = JSON.parse(result.stdout);
  assert.equal(json.tools.claude.status, "ok");
  assert.equal(json.tools.claude.fiveHour.remaining, 59);
  assert.equal(json.tools.claude.weekly.remaining, 26);
  assert.equal(json.tools.commandcode.status, "unavailable");

  const recorded = JSON.parse(fs.readFileSync(logFile, "utf8"));
  assert.equal(fs.realpathSync.native(recorded.cwd), fs.realpathSync.native(os.tmpdir()));
  assert.deepEqual(recorded.args, ["-p", "/usage"]);
  assert.equal(recorded.claudecode, null);
  assert.equal(recorded.entrypoint, null);
  assert.equal(recorded.sessionId, null);
  assert.equal(recorded.configDir, dir);
  assert.equal(recorded.auth, "keep-me");
});

test("times out a hanging tool without blocking other tools", async t => {
  const { dir } = fixture(t);
  const binDir = path.join(dir, "hang bin");
  fs.mkdirSync(binDir);
  const fastHelper = path.join(dir, "fast.mjs");
  const slowHelper = path.join(dir, "slow.mjs");
  fs.writeFileSync(fastHelper, "console.log('Current session: 25% used');\n");
  fs.writeFileSync(slowHelper, "setTimeout(() => {}, 60000);\n");

  const isWin = process.platform === "win32";
  const makeBin = (name, target) => {
    const file = path.join(binDir, isWin ? name + ".cmd" : name);
    if (isWin) fs.writeFileSync(file, `@echo off\r\n"${process.execPath}" "${target}" %*\r\n`);
    else fs.writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${target}" "$@"\n`, { mode: 0o755 });
    return file;
  };

  const result = await readQuotas({
    config: { tools: { agy: true, codex: false, commandcode: false } },
    timeoutMs: 4000,
    env: {
      ...process.env,
      AUDRA_CLAUDE_BIN: makeBin("claude", fastHelper),
      AUDRA_AGY_BIN: makeBin("agy", slowHelper),
    },
  });
  assert.equal(result.tools.claude.status, "ok");
  assert.equal(result.tools.claude.fiveHour.remaining, 75);
  assert.equal(result.tools.agyGemini.status, "unavailable");
  assert.equal(result.tools.agyClaudeGpt.status, "unavailable");
});
