import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function dataDir(env = process.env) {
  return env.AUDRA_HOME || join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "audra");
}

const tools = ["codex", "agy", "commandcode"];
const switches = ["planGate", "requireAgentModel", "lessonsReminder"];
// Apps Audra can be set up in. Only the first three are also tools and can advise from another app.
export const ADVISORS = ["claude", "codex", "agy"];
export const APPS = [...ADVISORS, "cursor", "copilot", "opencode", "other"];
export const MODES = ["single", "subagents"];

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// tools.claude was added in 0.6.0. A missing key means true.
export function isEnabled(config, tool) {
  return tool === "claude" ? config?.tools?.claude !== false : config?.tools?.[tool] === true;
}

function validHosts(config) {
  if (!("hosts" in config)) return true;
  // Command Code can't be an app or an advisor. An advisor is one of the three tools, or the app's own
  // main session, written as the app's name.
  return isObject(config.hosts) && Object.entries(config.hosts).every(([app, entry]) =>
    APPS.includes(app) && (!ADVISORS.includes(app) || isEnabled(config, app)) &&
    isObject(entry) && MODES.includes(entry.mode) &&
    (entry.advisor === app || (ADVISORS.includes(entry.advisor) && isEnabled(config, entry.advisor))));
}

export function valid(config) {
  if (config?.version !== 1) return false;
  if (!tools.every(key => typeof config.tools?.[key] === "boolean")) return false;
  if ("claude" in config.tools && typeof config.tools.claude !== "boolean") return false;
  if (!switches.every(key => typeof config[key] === "boolean")) return false;
  if (!validHosts(config)) return false;
  // Added after 0.1.0, so older files may not have them. A missing switch is off.
  if (["titleReminder", "projectCards", "quotaCheck"].some(key => key in config && typeof config[key] !== "boolean")) return false;

  const order = config.codePreference;
  return Array.isArray(order) && new Set(order).size === order.length &&
    order.every(name => name === "claude" || tools.includes(name));
}

export function loadConfig(dir = dataDir()) {
  try {
    const raw = readFileSync(join(dir, "config.json"), "utf8");
    const config = JSON.parse(raw.replace(/^\uFEFF/, ""));
    return valid(config) ? config : null;
  } catch {
    return null;
  }
}
