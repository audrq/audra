import test from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { brainSettings, dataDir, loadConfig } from "../hooks/lib/config.mjs";
import { existsSync } from "node:fs";
import { defaults, fixture } from "./helpers.mjs";

test("Audra uses the Claude config directory unless AUDRA_HOME is set", () => {
  assert.equal(dataDir({}), join(homedir(), ".claude", "audra"));
  assert.equal(dataDir({ CLAUDE_CONFIG_DIR: "custom" }), join("custom", "audra"));
  assert.equal(dataDir({ CLAUDE_CONFIG_DIR: "custom", AUDRA_HOME: "local" }), "local");
});

test("config requires the original switches, known tools and a preference list without duplicates", t => {
  const { home, configure } = fixture(t);
  assert.equal(loadConfig(home), null);
  for (const bad of ["{", "null", "[]", "{}", { version: 2 }, { tools: {} },
    { tools: { ...defaults.tools, agy: 0 } }, { planGate: "true" },
    { requireAgentModel: undefined }, { lessonsReminder: null },
    { codePreference: "claude" }, { codePreference: ["other"] },
    { codePreference: ["claude", "claude"] }]) {
    configure(bad);
    assert.equal(loadConfig(home), null);
  }
  configure("\uFEFF" + JSON.stringify(defaults));
  assert.deepEqual(loadConfig(home), defaults);
  configure({ quotaCheck: undefined });
  assert.equal(loadConfig(home)?.quotaCheck, undefined);
  for (const quotaCheck of [null, "true", 1]) {
    configure({ quotaCheck });
    assert.equal(loadConfig(home), null);
  }
  configure({ tools: { ...defaults.tools, agy: true }, codePreference: ["agy", "claude"] });
  assert.deepEqual(loadConfig(home).codePreference, ["agy", "claude"]);
});

test("files from 0.5 stay valid and host entries are checked", t => {
  const { home, configure } = fixture(t);
  const tools = { codex: true, agy: false, commandcode: true };
  configure({ tools, hosts: undefined });
  assert.deepEqual(loadConfig(home).tools, tools);
  configure({ tools: { ...tools, claude: false }, hosts: { codex: { mode: "subagents", advisor: "codex" } } });
  assert.ok(loadConfig(home));
  configure({ tools, hosts: { codex: { mode: "single", advisor: "claude" } } });
  assert.ok(loadConfig(home));
  const entry = { mode: "single", advisor: "claude" };
  for (const bad of [
    { tools: { ...tools, claude: "yes" } },
    ...[null, [], "claude", { grok: entry }, { commandcode: entry }, { claude: null }, { claude: { mode: "single" } },
      { claude: { ...entry, mode: "both" } }, { claude: { ...entry, advisor: "commandcode" } },
      { claude: { ...entry, advisor: "agy" } }, { agy: entry }].map(hosts => ({ tools, hosts })),
    { tools: { ...tools, claude: false }, hosts: { claude: { mode: "single", advisor: "codex" } } },
    { tools: { ...tools, claude: false }, hosts: { codex: entry } },
  ]) {
    configure(bad);
    assert.equal(loadConfig(home), null, JSON.stringify(bad));
  }
});

test("new apps need no membership and only allow a tool or themselves as advisor", t => {
  const { home, configure } = fixture(t);
  const tools = { codex: false, agy: false, commandcode: false };
  for (const app of ["cursor", "copilot", "opencode", "other"]) {
    configure({ tools, codePreference: [], hosts: { [app]: { mode: "subagents", advisor: app } } });
    assert.ok(loadConfig(home), app);
    for (const advisor of ["codex", "commandcode", "grok"]) {
      configure({ tools, codePreference: [], hosts: { [app]: { mode: "single", advisor } } });
      assert.equal(loadConfig(home), null, `${app} ${advisor}`);
    }
  }
});

test("the brain is off unless its settings are complete and correct", () => {
  const off = { enabled: false, folders: [], grow: false, memories: false, documents: false, error: null };
  assert.deepEqual(brainSettings(defaults), off);
  assert.deepEqual(brainSettings(null), off);
  assert.deepEqual(brainSettings({ brain: { enabled: false } }), off);
  assert.deepEqual(brainSettings({ brain: { enabled: true, sessions: { enabled: false } } }), { ...off, enabled: true });
  assert.deepEqual(brainSettings({ brain: { enabled: true, grow: true, memories: true, documents: true } }),
    { ...off, enabled: true, grow: true, memories: true, documents: true });
  assert.deepEqual(brainSettings({ brain: { enabled: true, grow: false } }), { ...off, enabled: true });

  const path = resolve("notes");
  const folders = [{ path: join(path, "x", "..") }, { path: resolve("cards"), type: "card", project: " demo " }];
  assert.deepEqual(brainSettings({ brain: { enabled: true, folders } }), {
    ...off, enabled: true,
    folders: [{ path, type: "lesson", project: null }, { path: resolve("cards"), type: "card", project: "demo" }],
  });

  const share = "server/share";
  for (const brain of [null, true, [], {}, { enabled: "yes" }, { enabled: true, folders: {} },
    ...["grow", "memories", "documents"].flatMap(key => [null, "yes", 1].map(value => ({ enabled: true, grow: true, memories: true, [key]: value }))),
    ...[null, "notes", {}, { path: "" }, { path: 1 }, { path: "notes" }, { path: "//" + share }, { path: "\\\\server\\share" },
      { path, type: "session" }, { path, type: null }, { path, project: "" }, { path, project: 1 },
    ].map(folder => ({ enabled: true, folders: [folder] })),
    { enabled: true, folders: [{ path }, { path: join(path, ".") }] }]) {
    const { error, ...rest } = brainSettings({ brain });
    assert.deepEqual(rest, { enabled: false, folders: [], grow: false, memories: false, documents: false }, JSON.stringify(brain));
    assert.match(error, /^brain/, JSON.stringify(brain));
  }
});

test("bad brain settings leave the hooks working", t => {
  const { home, configure, invoke } = fixture(t);
  for (const brain of [null, "on", { enabled: 1 }, { enabled: true, folders: [{ path: "relative" }] }]) {
    configure({ brain });
    assert.ok(loadConfig(home));
    const event = { hook_event_name: "PreToolUse", session_id: "a", tool_name: "Agent", tool_input: {} };
    assert.equal(invoke("plan-gate", event).permissionDecision, "deny");
  }
});

for (const name of ["CURSOR_PLUGIN_ROOT", "CURSOR_VERSION", "GROK_PLUGIN_ROOT", "GROK_HOOK_EVENT", "COPILOT_PLUGIN_DATA"]) {
  test(`hooks stay silent when ${name} is set`, t => {
    const { env, configure, invoke } = fixture(t);
    configure();
    const event = { hook_event_name: "PreToolUse", session_id: "a", tool_name: "Agent", tool_input: {} };
    assert.equal(invoke("plan-gate", event).permissionDecision, "deny");
    env[name] = "set";
    assert.equal(invoke("plan-gate", event), undefined);
  });
}

test("hooks stay silent in Codex", t => {
  const { env, state, configure, invoke } = fixture(t);
  configure();
  const event = { hook_event_name: "PreToolUse", session_id: "a", tool_name: "Agent", tool_input: {} };
  assert.equal(invoke("plan-gate", event).permissionDecision, "deny");
  env.PLUGIN_ROOT = "plugin";
  const failure = { hook_event_name: "PostToolUseFailure", session_id: "a", tool_name: "Read", error: "missing" };
  for (const script of ["plan-gate", "card-gate", "quota-gate"]) assert.equal(invoke(script, event), undefined);
  for (let i = 0; i < 3; i++) assert.equal(invoke("lessons-reminder", failure), undefined);
  assert.equal(invoke("title-reminder", { hook_event_name: "UserPromptSubmit", session_id: "a", prompt: "hi" }), undefined);
  assert.equal(existsSync(state), false);
});

test("missing, invalid and disabled config leave all hooks silent with no state", t => {
  const { state, configure, invoke } = fixture(t);
  for (const config of [undefined, "{", { planGate: 1 },
    { planGate: false, requireAgentModel: false, lessonsReminder: false, titleReminder: false,
      projectCards: false, quotaCheck: false }]) {
    if (config !== undefined) configure(config);
    assert.equal(invoke("title-reminder", {
      hook_event_name: "UserPromptSubmit", session_id: "a", prompt: "hello",
    }), undefined);
    assert.equal(invoke("plan-gate", {
      hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: {},
    }), undefined);
    assert.equal(invoke("lessons-reminder", {
      hook_event_name: "PostToolUseFailure", session_id: "a", tool_name: "Read", error: "missing",
    }), undefined);
    assert.equal(invoke("card-gate", {
      hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: {}, cwd: process.cwd(),
    }), undefined);
    assert.equal(invoke("quota-gate", {
      hook_event_name: "PreToolUse", session_id: "a", tool_name: "Agent", tool_input: {},
    }), undefined);
    assert.equal(existsSync(state), false);
  }
});
