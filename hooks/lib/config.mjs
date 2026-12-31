import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

export function dataDir(env = process.env) {
  return env.AUDRA_HOME || join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "audra");
}

const tools = ["codex", "agy", "commandcode"];
const switches = ["planGate", "requireAgentModel", "lessonsReminder"];
// Apps Audra can be set up in. Only the first three are also tools and can advise from another app.
export const ADVISORS = ["claude", "codex", "agy"];
export const APPS = [...ADVISORS, "cursor", "copilot", "opencode", "other"];
export const MODES = ["single", "subagents"];
export const FOLDER_TYPES = ["lesson", "card"];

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

/** What is wrong with a folder entry, or null. */
export function folderProblem(folder) {
  if (!isObject(folder)) return "must be an object";
  const { path, type, project } = folder;
  if (typeof path !== "string" || !path.trim()) return "needs a path";
  if (/^[\\/]{2}/.test(path)) return "can't be a network path";
  // Windows also calls \folder absolute, but its drive depends on the current folder.
  if (!isAbsolute(path) || (process.platform === "win32" && !/^[a-z]:/i.test(path))) return "needs an absolute path";
  if (type !== undefined && !FOLDER_TYPES.includes(type)) return `type must be one of: ${FOLDER_TYPES.join(", ")}`;
  if (project != null && (typeof project !== "string" || !project.trim())) return "project must be a project ID";
  return null;
}

/**
 * Checks the brain settings apart from valid(), so a mistake here can't switch the hooks off.
 * Always returns { enabled, folders, grow, memories, documents, error }. With an error everything is off and there are no folders.
 */
export function brainSettings(config) {
  const off = error => ({ enabled: false, folders: [], grow: false, memories: false, documents: false, error });
  const brain = config?.brain;
  if (brain === undefined) return off(null);
  if (!isObject(brain)) return off("brain must be an object");
  if (typeof brain.enabled !== "boolean") return off("brain.enabled must be true or false");
  for (const key of ["grow", "memories", "documents"]) {
    if (brain[key] !== undefined && typeof brain[key] !== "boolean") return off(`brain.${key} must be true or false`);
  }
  const entries = brain.folders ?? [];
  if (!Array.isArray(entries)) return off("brain.folders must be a list");

  const folders = [];
  const seen = new Set();
  for (const [i, entry] of entries.entries()) {
    const problem = folderProblem(entry);
    if (problem) return off(`brain.folders[${i}] ${problem}`);
    const path = resolve(entry.path);
    const same = process.platform === "win32" ? path.toLowerCase() : path;
    if (seen.has(same)) return off(`brain.folders[${i}] is listed twice`);
    seen.add(same);
    folders.push({ path, type: entry.type ?? "lesson", project: entry.project?.trim() ?? null });
  }
  return {
    enabled: brain.enabled, folders, grow: brain.grow === true, memories: brain.memories === true,
    documents: brain.documents === true, error: null,
  };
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
