import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function dataDir(env = process.env) {
  return env.AUDRA_HOME || join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "audra");
}

const tools = ["codex", "agy", "commandcode"];
const switches = ["planGate", "requireAgentModel", "lessonsReminder"];

function valid(config) {
  if (config?.version !== 1) return false;
  if (!tools.every(key => typeof config.tools?.[key] === "boolean")) return false;
  if (!switches.every(key => typeof config[key] === "boolean")) return false;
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
