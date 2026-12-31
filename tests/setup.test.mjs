import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ADVISORS, APPS, MODES,loadConfig, valid } from "../hooks/lib/config.mjs";
import { check, mergeAnswers, parseArgs, readDeveloperMode, save, workerTable } from "../scripts/setup.mjs";
import { defaults, fixture, root } from "./helpers.mjs";

const script = path.join(root, "scripts", "setup.mjs");
const all = { claude: true, codex: true, agy: true, commandcode: true };
const read = file => fs.readFileSync(file, "utf8");

test("arguments are checked before anything runs", () => {
  assert.deepEqual(parseArgs(["check"]), { command: "check" });
  assert.deepEqual(parseArgs(["save", "--host", "agy", "--input", "a.json"]), { command: "save", host: "agy", input: "a.json" });
  for (const bad of [[], ["other"], ["toString"], ["check", "--host", "claude"], ["save", "--host", "claude"],
    ["save", "--input", "a.json"], ["table"], ["table", "--host"], ["table", "--host", "commandcode"],
    ["table", "--host", "grok"]]) {
    assert.throws(() => parseArgs(bad), { code: 2 }, bad.join(" "));
  }
});

test("Developer Mode is read without depending on the Windows language", async () => {
  const key = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion";
  const ok = stdout => ({ ok: true, code: 0, stdout, stderr: "" });
  const failed = { ok: false, code: 1, stdout: "", stderr: "HATA" };
  const value = hex => ok(`\r\n${key}\\AppModelUnlock\r\n    AllowDevelopmentWithoutDevLicense    REG_DWORD    ${hex}\r\n\r\n`);
  const mode = (unlock, parent = failed) => readDeveloperMode({
    platform: "win32", env: {}, run: async (exe, args) => {
      assert.equal(args[0], "query", "never write to the registry");
      return args[1].endsWith("AppModelUnlock") ? unlock : parent;
    },
  });
  assert.equal(await mode(value("0x1")), "on");
  assert.equal(await mode(value("0x0")), "off");
  assert.equal(await mode(ok(`\r\n${key}\\AppModelUnlock\r\n    Other    REG_DWORD    0x1\r\n`)), "off");
  assert.equal(await mode(failed, ok(`${key}\\App Paths\r\n${key}\\Run\r\n`)), "off");
  assert.equal(await mode(failed, ok(`${key}\\App Paths\r\n${key}\\AppModelUnlock\r\n`)), "unknown");
  assert.equal(await mode(failed), "unknown");
  assert.equal(await mode({ ok: false, stdout: "", stderr: "" }, ok(`${key}\\Run\r\n`)), "unknown");
  const throws = async () => { throw new Error("no reg"); };
  assert.equal(await readDeveloperMode({ platform: "win32", env: {}, run: throws }), "unknown");
  assert.equal(await readDeveloperMode({ platform: "linux", env: {}, run: throws }), "not-applicable");
});

test("check reports versions and falls back to cmdc", async () => {
  const calls = [];
  const run = async (exe, args) => {
    calls.push([exe, ...args]);
    if (exe === "claude-x") return { ok: true, stdout: "2.3.4 (Claude Code)\n", stderr: "" };
    if (exe === "agy-x") throw new Error("broken");
    if (exe === "cmdc") return { ok: true, stdout: "", stderr: "cmdc v1.0.0-beta.2\n" };
    return { ok: false, stdout: "9.9.9", stderr: "" };
  };
  const env = { AUDRA_CLAUDE_BIN: "claude-x", AUDRA_AGY_BIN: "agy-x" };
  assert.deepEqual(await check({ platform: "linux", run, env }), {
    platform: "linux",
    developerMode: "not-applicable",
    tools: { claude: "2.3.4", codex: null, agy: null, commandcode: "1.0.0-beta.2" },
    install: {
      codex: "npm install -g @openai/codex",
      agy: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    },
  });
  assert.ok(calls.every(call => call.length === 2 && call[1] === "--version"));
});

test("check gives the install command for missing tools only and never runs it", async () => {
  const npm = { codex: "npm install -g @openai/codex", commandcode: "npm install -g command-code" };
  const unix = {
    ...npm,
    claude: "curl -fsSL https://claude.ai/install.sh | bash",
    agy: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
  };
  const windows = {
    ...npm,
    claude: "irm https://claude.ai/install.ps1 | iex",
    agy: "irm https://antigravity.google/cli/install.ps1 | iex",
  };
  for (const [platform, commands] of [["win32", windows], ["darwin", unix], ["linux", unix]]) {
    const calls = [];
    const missing = async (exe, args) => {
      calls.push(args[0]);
      return { ok: false, stdout: "", stderr: "" };
    };
    assert.deepEqual((await check({ platform, run: missing, env: {} })).install, commands);
    assert.ok(calls.every(arg => arg === "--version" || arg === "query"));
    const found = async () => ({ ok: true, code: 0, stdout: "1.2.3", stderr: "" });
    assert.deepEqual((await check({ platform, run: found, env: {} })).install, {});
  }
});

test("every host, mode and advisor combination gives a valid config", () => {
  for (const host of ADVISORS) for (const mode of MODES) for (const advisor of ADVISORS) {
    const tools = { [host]: true, [advisor]: true };
    const config = mergeAnswers(null, host, { mode, advisor, tools });
    assert.ok(valid(config));
    assert.deepEqual(config.hosts, { [host]: { mode, advisor } });
    assert.equal(config.planGate, host === "claude");
    assert.equal(config.quotaCheck, host === "claude");
    if (advisor !== host) {
      assert.throws(() => mergeAnswers(null, host, { mode, advisor, tools: { [advisor]: false } }), { code: 2 });
    }
  }
  assert.deepEqual(mergeAnswers(null, "agy", { mode: "single", tools: all }).codePreference,
    ["agy", "claude", "codex", "commandcode"]);
});

test("apps that aren't tools are set up without a membership", () => {
  const others = APPS.filter(app => !ADVISORS.includes(app));
  for (const host of others) {
    for (const mode of MODES) {
      const config = mergeAnswers(null, host, { mode });
      assert.ok(valid(config));
      assert.deepEqual(config.hosts, { [host]: { mode, advisor: host } });
      assert.deepEqual(Object.keys(config.tools).sort(), Object.keys(all).sort());
      assert.ok(Object.values(config.tools).every(on => on === false));
      assert.deepEqual(config.codePreference, []);
      assert.equal(config.planGate, false);
    }
    for (const advisor of ADVISORS) {
      assert.ok(valid(mergeAnswers(null, host, { mode: "single", advisor, tools: { [advisor]: true } })));
      assert.throws(() => mergeAnswers(null, host, { mode: "single", advisor }), { code: 2 });
    }
    const wrong = others.find(app => app !== host);
    assert.throws(() => mergeAnswers(null, host, { mode: "single", advisor: wrong }), { code: 2 });
    assert.throws(() => mergeAnswers(null, "claude", { mode: "single", advisor: host }), { code: 2 });
    assert.throws(() => mergeAnswers(null, host, { mode: "single", tools: { [host]: true } }), { code: 2 });
    assert.throws(() => mergeAnswers(null, host, { mode: "single", removeHosts: [host] }), { code: 2 });
  }
});

test("configs from 0.5 and 0.6 can add a new app and remove it again", t => {
  const tools = { codex: true, agy: false, commandcode: false };
  const { hosts, ...older } = { ...defaults, tools, codePreference: ["codex"] };
  const newer = { ...defaults, tools: { claude: false, ...tools }, codePreference: ["codex"],
    hosts: { codex: { mode: "single", advisor: "codex" } } };
  const { home } = fixture(t);
  for (const old of [older, newer]) {
    assert.ok(valid(old));
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify(old));
    save({ host: "cursor", answers: { mode: "subagents" }, dir: home });
    assert.deepEqual(loadConfig(home),
      { ...old, hosts: { ...old.hosts, cursor: { mode: "subagents", advisor: "cursor" } } });
    assert.ok(fs.existsSync(path.join(home, "workers-cursor.md")));
    save({ host: "codex", answers: { mode: "single", removeHosts: ["cursor"] }, dir: home });
    assert.equal("cursor" in loadConfig(home).hosts, false);
    assert.ok(!fs.existsSync(path.join(home, "workers-cursor.md")));
  }
});

test("answers that don't fit are rejected", () => {
  for (const bad of [null, [], {}, { mode: "other" }, { mode: "single", advisor: "commandcode" },
    { mode: "single", tools: { claude: false } }, { mode: "single", tools: { other: true } },
    { mode: "single", tools: { codex: 1 } }, { mode: "single", planGate: "yes" }, { mode: "single", extra: 1 },
    { mode: "single", codePreference: ["codex"] }, { mode: "single", codePreference: ["claude", "claude"] }]) {
    assert.throws(() => mergeAnswers(null, "claude", bad), { code: 2 }, JSON.stringify(bad));
  }
});

test("saving merges answers and leaves other choices and apps alone", t => {
  const { home, configure } = fixture(t);
  const old = { ...defaults, tools: { codex: true, agy: false, commandcode: true }, codePreference: ["codex", "commandcode"],
    lessonsReminder: false, quotaCheck: undefined, hosts: undefined };
  configure(JSON.stringify(old));
  save({ host: "claude", answers: { mode: "subagents" }, dir: home });
  const first = loadConfig(home);
  assert.deepEqual(first.hosts, { claude: { mode: "subagents", advisor: "claude" } });
  assert.deepEqual(first.codePreference, ["codex", "commandcode"]);
  assert.equal(first.lessonsReminder, false);
  assert.equal("quotaCheck" in first, false);
  assert.ok(fs.statSync(path.join(home, "lessons")).isDirectory());

  save({ host: "codex", answers: { mode: "single", advisor: "claude", tools: { agy: true } }, dir: home });
  const second = loadConfig(home);
  assert.deepEqual(second.hosts, { ...first.hosts, codex: { mode: "single", advisor: "claude" } });
  assert.deepEqual(second.codePreference, ["codex", "agy", "commandcode"]);
  assert.equal(second.planGate, true);
  // The shared tool list changed, so the other app's table follows it.
  assert.match(read(path.join(home, "workers-claude.md")), /Gemini Neon/);
  assert.ok(!fs.existsSync(path.join(home, "workers-codex.md")));

  const before = read(path.join(home, "config.json"));
  assert.throws(() => save({ host: "claude", answers: { tools: { codex: false } }, dir: home }), /codex must stay on/);
  assert.throws(() => save({ host: "claude", answers: { advisor: "agy", tools: { agy: false } }, dir: home }), /advisor/);
  assert.equal(read(path.join(home, "config.json")), before);

  save({ host: "claude", answers: { mode: "single", tools: { agy: false } }, dir: home });
  assert.ok(!fs.existsSync(path.join(home, "workers-claude.md")));
  assert.deepEqual(loadConfig(home).codePreference, ["codex", "commandcode"]);
  assert.deepEqual(fs.readdirSync(home).sort(), ["config.json", "lessons"]);
});

test("removeHosts drops other apps and their tables so a membership can end", t => {
  const { home } = fixture(t);
  const file = app => path.join(home, `workers-${app}.md`);
  save({ host: "codex", answers: { mode: "subagents", tools: all }, dir: home });
  save({ host: "agy", answers: { mode: "subagents", advisor: "codex" }, dir: home });
  save({ host: "claude", answers: { mode: "subagents", advisor: "codex" }, dir: home });
  const before = read(path.join(home, "config.json"));
  const drop = answers => save({ host: "claude", answers: { tools: { codex: false }, ...answers }, dir: home });

  for (const removeHosts of ["codex", ["other"], ["commandcode"], ["claude"]]) {
    assert.throws(() => drop({ removeHosts }), { code: 2 });
  }
  assert.throws(() => drop({ advisor: "claude" }), /set up in Codex/);
  assert.throws(() => drop({ advisor: "claude", removeHosts: ["codex"] }), /Antigravity uses codex as its advisor/);
  assert.throws(() => drop({ removeHosts: ["codex", "agy"] }), /Claude Code uses codex as its advisor/);
  assert.equal(read(path.join(home, "config.json")), before);
  assert.ok(fs.existsSync(file("codex")));

  save({ host: "agy", answers: { advisor: "agy" }, dir: home });
  drop({ advisor: "claude", removeHosts: ["codex"] });
  const config = loadConfig(home);
  assert.deepEqual(Object.keys(config.hosts).sort(), ["agy", "claude"]);
  assert.equal(config.tools.codex, false);
  assert.ok(!config.codePreference.includes("codex"));
  assert.ok(!fs.existsSync(file("codex")));
  assert.doesNotMatch(read(file("agy")), /Codex/);
  // Removing an app that has no entry changes nothing.
  drop({ removeHosts: ["codex"] });
  assert.deepEqual(loadConfig(home), config);
});

test("project cards chosen in another app don't turn Claude Code's other switches off", () => {
  const other = mergeAnswers(null, "cursor", { mode: "single", projectCards: true });
  const claude = mergeAnswers(other, "claude", { mode: "single" });
  for (const key of ["planGate", "requireAgentModel", "lessonsReminder", "titleReminder", "projectCards", "quotaCheck"]) {
    assert.equal(claude[key], true, key);
  }
});

test("Claude Code doesn't inherit switches written for another app", () => {
  const keys = ["planGate", "requireAgentModel", "lessonsReminder", "titleReminder", "projectCards", "quotaCheck"];
  const states = config => keys.map(key => config[key]);
  const codex = mergeAnswers(null, "codex", { mode: "single" });
  assert.deepEqual(states(codex), keys.map(() => false));
  assert.deepEqual(states(mergeAnswers(codex, "claude", { mode: "single" })), keys.map(() => true));
  const answered = mergeAnswers(codex, "claude", { mode: "single", titleReminder: false });
  assert.deepEqual(states(answered), keys.map(key => key !== "titleReminder"));
  // Once Claude Code has an entry, its saved values stay.
  assert.deepEqual(mergeAnswers(answered, "claude", {}), answered);

  // A 0.5 file has no hosts, so its switches were chosen in Claude Code.
  const { hosts, ...old } = { ...defaults, ...Object.fromEntries(keys.map(key => [key, false])) };
  assert.deepEqual(states(mergeAnswers(old, "claude", { mode: "single" })), keys.map(() => false));

  // Choices from 0.5 survive a setup in another app, including switches the file doesn't have.
  const { quotaCheck, ...chosen } = { ...old, planGate: true };
  const viaCodex = mergeAnswers(chosen, "codex", { mode: "single" });
  const kept = mergeAnswers(viaCodex, "claude", { mode: "single" });
  assert.deepEqual(states(kept), [true, false, false, false, false, undefined]);

  // Missing switches count as off.
  const { titleReminder, projectCards, quotaCheck: quota, ...partial } = codex;
  assert.deepEqual(states(mergeAnswers(partial, "claude", { mode: "single" })), keys.map(() => true));
});

test("the brain is only turned on by its own answer and keeps its settings", t => {
  const { home } = fixture(t);
  const file = path.join(home, "config.json");
  const saveAs = (host, answers) => save({ host, answers, dir: home }).config.brain;
  assert.equal("brain" in save({ host: "codex", answers: { mode: "single" }, dir: home }).config, false);
  assert.equal("brain" in save({ host: "claude", answers: { mode: "single" }, dir: home }).config, false);

  const folders = [{ path: path.join(home, "notes"), type: "lesson" }];
  assert.deepEqual(saveAs("claude", { brain: { folders } }), { enabled: false, folders });
  assert.deepEqual(saveAs("claude", { brain: { enabled: true } }), { enabled: true, folders });
  assert.deepEqual(saveAs("codex", { mode: "subagents" }), { enabled: true, folders });
  assert.deepEqual(saveAs("claude", { brain: { enabled: false } }), { enabled: false, folders });
  assert.deepEqual(saveAs("claude", { brain: { folders: [] } }), { enabled: false, folders: [] });

  const before = read(file);
  for (const brain of [true, null, [], { enabled: "yes" }, { sessions: {} }, { folders: [{ path: "notes" }] }]) {
    assert.throws(() => saveAs("claude", { brain }), { code: 2 }, JSON.stringify(brain));
  }
  assert.equal(read(file), before);

  // Settings of a later version survive, and a broken value can be replaced but isn't touched on its own.
  const withBrain = brain => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(before), brain }));
  withBrain({ enabled: true, sessions: { enabled: true } });
  assert.deepEqual(saveAs("claude", { brain: { enabled: false } }), { enabled: false, sessions: { enabled: true } });
  withBrain("broken");
  assert.equal(saveAs("claude", {}), "broken");
  assert.deepEqual(saveAs("claude", { brain: { enabled: true } }), { enabled: true });
});

test("the command line saves, prints the table and never overwrites a broken config", t => {
  const { dir, home, env, configure } = fixture(t);
  const input = path.join(dir, "answers.json");
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, env, encoding: "utf8", timeout: 10000 });
  const saveAs = (host, answers) => {
    fs.writeFileSync(input, "\uFEFF" + JSON.stringify(answers));
    return run("save", "--host", host, "--input", input);
  };
  assert.equal(run("save", "--host", "claude").status, 2);
  assert.equal(run("save", "--host", "claude", "--input", path.join(dir, "missing.json")).status, 2);
  assert.equal(run("table", "--host", "claude").status, 1);
  assert.equal(run("--help").status, 0);

  const saved = saveAs("codex", { mode: "subagents", advisor: "claude", tools: { claude: true } });
  assert.equal(saved.status, 0, saved.stderr);
  const table = run("table", "--host", "codex");
  assert.equal(table.status, 0, table.stderr);
  assert.equal(table.stdout, read(path.join(home, "workers-codex.md")));
  assert.ok(saved.stdout.endsWith(table.stdout));
  assert.equal(run("table", "--host", "agy").status, 1);
  assert.equal(saveAs("codex", { mode: "single" }).status, 0);
  assert.equal(run("table", "--host", "codex").status, 1);

  for (const broken of ["{", JSON.stringify({ ...defaults, hosts: { claude: {} } })]) {
    configure(broken);
    const result = saveAs("claude", { mode: "single" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /left alone/);
    assert.equal(read(path.join(home, "config.json")), broken);
  }
});

test("worker tables name only enabled tools and respect the effort cap", () => {
  const skill = read(path.join(root, "skills/plan/SKILL.md")).replace(/\r\n/g, "\n");
  const work = skill.match(/\| Work \|.+\n\|[-|]+\n((?:\|.+\n)+)/)[1].trim().split("\n").map(row => row.split("|")[1].trim());
  const names = { claude: /Claude|Opus|Sonnet|Haiku/, codex: /Codex/, agy: /Gemini/, commandcode: /Command Code/ };
  const isTool = app => ADVISORS.includes(app);
  for (const host of APPS) for (const advisor of new Set([...ADVISORS, host])) for (let bits = 0; bits < 16; bits++) {
    const tools = Object.fromEntries(Object.keys(all).map((tool, i) => [tool, Boolean(bits & (1 << i))]));
    if ((isTool(host) && !tools[host]) || (isTool(advisor) && !tools[advisor])) continue;
    const config = mergeAnswers(null, host, { mode: "subagents", advisor, tools });
    const rows = workerTable(config, host).split("\n").filter(line => line.startsWith("| ")).slice(1)
      .map(line => line.split("|").slice(1, -1).map(cell => cell.trim()));
    assert.deepEqual(rows.map(row => row[0]), [...work, "Plan review and final check"]);
    const row = name => rows.find(([label]) => label === name);
    for (const cells of rows) {
      assert.ok(cells.length === 3 && cells.every(Boolean), cells.join("|"));
      const text = cells.slice(1).join(" ");
      for (const [tool, name] of Object.entries(names)) {
        if (!tools[tool]) assert.doesNotMatch(text, name, `${tool} is off: ${text}`);
      }
      const people = cells[1].split("; ");
      const efforts = cells[2].split("; ");
      people.forEach((person, i) => {
        if (/Sonnet|Haiku/.test(person)) assert.doesNotMatch(efforts[efforts.length === 1 ? 0 : i], /high|max/, text);
      });
      assert.doesNotMatch(text, /\d/);
    }
    const strongest = isTool(advisor) ? names[advisor] : /strongest model available in/i;
    assert.match(row("Architecture and planning")[1], strongest);
    assert.match(row("Security design and review")[1], strongest);
    if (!isTool(host)) {
      assert.match(row("Implement or fix code")[1], /subagent in /i);
      assert.match(row("Code review outside security")[1], /on a different model/);
    }
    assert.match(row("Plan review and final check")[1], advisor === host ? /main session/ : names[advisor]);
    assert.equal(/Not available/.test(row("Generate or edit images")[1]), !tools.codex && !tools.agy);
    for (const [label, who] of rows) {
      if (who.includes("Command Code")) assert.match(label, /batch|Tests|very large/);
    }
  }
});
