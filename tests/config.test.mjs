import test from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { dataDir, loadConfig } from "../hooks/lib/config.mjs";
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
