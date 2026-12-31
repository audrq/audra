import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OTHER_APP_VARS } from "../hooks/lib/run.mjs";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const defaults = {
  version: 1,
  tools: { claude: true, codex: false, agy: false, commandcode: false },
  hosts: { claude: { mode: "subagents", advisor: "claude" } },
  codePreference: ["claude"],
  planGate: true,
  requireAgentModel: true,
  lessonsReminder: true,
  titleReminder: true,
  projectCards: true,
  quotaCheck: true,
};

export function fixture(t) {
  const dir = fs.mkdtempSync(path.join(root, ".audra-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, "audra");
  const state = path.join(dir, "state");
  const env = { ...process.env, CLAUDE_CONFIG_DIR: dir, AUDRA_HOME: "", AUDRA_STATE: state };
  // The tests may run inside one of the apps where the hooks stay silent.
  for (const key of Object.keys(env)) if (OTHER_APP_VARS.includes(key.toUpperCase())) delete env[key];
  // The setup hook is silent in a non-interactive run, and the tests may be inside one.
  delete env.CLAUDE_CODE_ENTRYPOINT;
  fs.mkdirSync(home);

  function configure(values = {}) {
    const raw = typeof values === "string" ? values : JSON.stringify({ ...defaults, ...values });
    fs.writeFileSync(path.join(home, "config.json"), raw);
  }

  function invokeRaw(script, event) {
    const input = typeof event === "string" ? event : JSON.stringify(event);
    const result = spawnSync(process.execPath, [path.join(root, "hooks", script + ".mjs")], {
      cwd: dir, env, input, encoding: "utf8", timeout: 10000,
    });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    assert.equal(result.stderr, "");
    if (result.stdout === "") return;
    assert.match(result.stdout, /^\{[^\r\n]+\}\r?\n$/);
    return JSON.parse(result.stdout);
  }

  function invoke(script, event) {
    const output = invokeRaw(script, event);
    if (!output) return;
    assert.deepEqual(Object.keys(output), ["hookSpecificOutput"]);
    return output.hookSpecificOutput;
  }
  return { dir, home, state, env, configure, invoke, invokeRaw };
}
