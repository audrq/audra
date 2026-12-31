#!/usr/bin/env node
// Checks the computer, saves setup answers and writes the worker table for one app.
// Exit codes: 0 done, 1 failed, 2 bad arguments or answers.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ADVISORS, APPS, MODES, brainSettings, dataDir, isEnabled, loadConfig, valid } from "../hooks/lib/config.mjs";
import { windowsProgram } from "./programs.mjs";
import { writeAtomic } from "./project-card.mjs";
import { agyBin, claudeBin, claudeEnv, resolveExe, runCommand } from "./quota.mjs";

const USAGE = `Usage:
  node setup.mjs check
  node setup.mjs save --host <app> --input <answers.json>
  node setup.mjs table --host <app>
Apps: ${APPS.join(", ")}`;
const TIMEOUT_MS = 10_000;
const TOOLS = ["claude", "codex", "agy", "commandcode"];
const SWITCHES = [
  "planGate", "requireAgentModel", "lessonsReminder", "titleReminder", "projectCards", "quotaCheck",
];
// Not a switch: a first Claude Code setup turns every switch on, and the brain starts off.
const BRAIN_KEYS = ["enabled", "folders"];
const HOST_NAMES = {
  claude: "Claude Code", codex: "Codex", agy: "Antigravity", cursor: "Cursor (Grok Build)",
  copilot: "GitHub Copilot CLI", opencode: "OpenCode", other: "Other app",
};

export class SetupError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

const argError = message => new SetupError(`${message}\n${USAGE}`, 2);
const answerError = message => new SetupError(message, 2);
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function parseArgs(argv) {
  if (argv.some(arg => arg === "-h" || arg === "--help")) return { command: "help" };
  const [command, ...rest] = argv;
  const wanted = { check: [], save: ["host", "input"], table: ["host"] };
  if (!Object.hasOwn(wanted, command ?? "")) {
    throw argError(command ? `Unknown command: ${command}` : "Missing command.");
  }
  const args = { command };
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i].replace(/^--/, "");
    if (!rest[i].startsWith("--") || !wanted[command].includes(name)) throw argError(`Unknown option: ${rest[i]}`);
    if (!rest[i + 1] || rest[i + 1].startsWith("--")) throw argError(`Missing value for ${rest[i]}`);
    args[name] = rest[i + 1];
  }
  for (const name of wanted[command]) if (!args[name]) throw argError(`Missing --${name}`);
  if (args.host && !APPS.includes(args.host)) throw argError(`Unknown host: ${args.host}`);
  return args;
}

// Computer check

const VERSION_KEY = "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion";

export async function readDeveloperMode({
  platform = process.platform, run = runCommand, env = process.env, timeoutMs = TIMEOUT_MS,
} = {}) {
  if (platform !== "win32") return "not-applicable";
  const reg = windowsProgram("reg.exe", env);
  const query = key => run(reg, ["query", key, "/reg:64"], { env, timeoutMs });
  try {
    const result = await query(VERSION_KEY + "\\AppModelUnlock");
    if (result.ok) {
      const value = result.stdout.match(/^\s*AllowDevelopmentWithoutDevLicense\s+REG_DWORD\s+0x([0-9a-f]+)\s*$/im);
      if (value) return parseInt(value[1], 16) ? "on" : "off";
      return /AllowDevelopmentWithoutDevLicense/i.test(result.stdout) ? "unknown" : "off";
    }
    // reg exits 1 for every failure and translates its messages, so list the parent to see if the key exists.
    if (result.code !== 1) return "unknown";
    const parent = await query(VERSION_KEY);
    return parent.ok && parent.stdout.trim() && !/\\AppModelUnlock\s*$/im.test(parent.stdout) ? "off" : "unknown";
  } catch {
    return "unknown";
  }
}

// Official install commands from the vendors' docs. Audra only prints them. The Windows ones are for PowerShell.
function installCommand(tool, platform) {
  if (tool === "codex") return "npm install -g @openai/codex";
  if (tool === "commandcode") return "npm install -g command-code";
  const base = tool === "claude" ? "https://claude.ai/install" : "https://antigravity.google/cli/install";
  return platform === "win32" ? `irm ${base}.ps1 | iex` : `curl -fsSL ${base}.sh | bash`;
}

export async function check({
  platform = process.platform, run = runCommand, env = process.env, timeoutMs = TIMEOUT_MS,
} = {}) {
  const version = async (exe, childEnv = env) => {
    try {
      const result = await run(exe, ["--version"], { env: childEnv, timeoutMs });
      if (!result.ok) return null;
      return `${result.stdout}\n${result.stderr ?? ""}`.match(/\d+(?:\.\d+)+(?:-[\w.]+)?/)?.[0] ?? null;
    } catch {
      return null;
    }
  };
  const [developerMode, claude, codex, agy, commandcode] = await Promise.all([
    readDeveloperMode({ platform, run, env, timeoutMs }),
    version(claudeBin(env), claudeEnv(env)),
    version(resolveExe("codex", env)),
    version(agyBin(env)),
    version(resolveExe("commandcode", env)).then(found => found ?? version(resolveExe("cmdc", env))),
  ]);
  const tools = { claude, codex, agy, commandcode };
  const missing = TOOLS.filter(tool => tools[tool] === null);
  const install = Object.fromEntries(missing.map(tool => [tool, installCommand(tool, platform)]));
  return { platform, developerMode, tools, install };
}

// Configuration

function checkAnswers(answers) {
  if (!isObject(answers)) throw answerError("The answers must be a JSON object.");
  for (const [key, value] of Object.entries(answers)) {
    if (key === "mode") {
      if (!MODES.includes(value)) throw answerError(`mode must be one of: ${MODES.join(", ")}`);
    } else if (key === "advisor") {
      if (!APPS.includes(value)) throw answerError(`advisor must be one of: ${ADVISORS.join(", ")}, or the app itself`);
    } else if (key === "tools") {
      if (!isObject(value) ||
          !Object.entries(value).every(([tool, on]) => TOOLS.includes(tool) && typeof on === "boolean")) {
        throw answerError(`tools must map ${TOOLS.join(", ")} to true or false`);
      }
    } else if (key === "codePreference") {
      if (!Array.isArray(value) || new Set(value).size !== value.length || !value.every(tool => TOOLS.includes(tool))) {
        throw answerError(`codePreference must list each tool at most once: ${TOOLS.join(", ")}`);
      }
    } else if (key === "removeHosts") {
      if (!Array.isArray(value) || !value.every(app => APPS.includes(app))) {
        throw answerError(`removeHosts must be a list of: ${APPS.join(", ")}`);
      }
    } else if (key === "brain") {
      if (!isObject(value) || !Object.keys(value).every(name => BRAIN_KEYS.includes(name))) {
        throw answerError(`brain must be an object with: ${BRAIN_KEYS.join(", ")}`);
      }
    } else if (SWITCHES.includes(key)) {
      if (typeof value !== "boolean") throw answerError(`${key} must be true or false`);
    } else {
      throw answerError(`Unknown answer: ${key}`);
    }
  }
}

export function mergeAnswers(existing, host, answers) {
  checkAnswers(answers);
  if (answers.tools?.[host] === false) {
    throw answerError(`${HOST_NAMES[host]} is the app being set up, so ${host} must stay on.`);
  }
  if (answers.removeHosts?.includes(host)) {
    throw answerError(`${HOST_NAMES[host]} is the app being set up, so its entry can't be removed.`);
  }

  const config = existing ? structuredClone(existing) : {
    version: 1,
    tools: Object.fromEntries(TOOLS.map(tool => [tool, false])),
    hosts: {},
    codePreference: [],
    ...Object.fromEntries(SWITCHES.map(key => [key, host === "claude"])),
  };
  // Only an app that is also a tool is a membership. The others add no key to tools.
  Object.assign(config.tools, answers.tools, ADVISORS.includes(host) ? { [host]: true } : {});
  // A first setup in another app asks only about projectCards and leaves the rest off.
  // That isn't a choice made for Claude Code.
  if (host === "claude" && existing?.hosts && !existing.hosts.claude &&
      !SWITCHES.some(key => key !== "projectCards" && existing[key])) {
    for (const key of SWITCHES) config[key] = true;
  }
  for (const key of SWITCHES) if (key in answers) config[key] = answers[key];

  if (answers.brain) {
    // Keep what the answer leaves out, such as the folders when only turning the brain on or off.
    config.brain = { enabled: false, ...(isObject(config.brain) ? config.brain : {}), ...answers.brain };
    const { error } = brainSettings(config);
    if (error) throw answerError(error);
  }

  const previous = config.hosts?.[host];
  const mode = answers.mode ?? previous?.mode;
  if (!mode) throw answerError(`Missing mode. Choose one of: ${MODES.join(", ")}`);
  const advisor = answers.advisor ?? previous?.advisor ?? host;
  config.hosts = { ...config.hosts, [host]: { ...previous, mode, advisor } };
  for (const app of answers.removeHosts ?? []) delete config.hosts[app];
  for (const [app, entry] of Object.entries(config.hosts)) {
    if (ADVISORS.includes(app) && !isEnabled(config, app)) {
      throw answerError(`Audra is also set up in ${HOST_NAMES[app]}, so ${app} must stay on unless removeHosts lists it.`);
    }
    if (entry.advisor === app) continue;
    if (!ADVISORS.includes(entry.advisor)) {
      const allowed = [...new Set([...ADVISORS, app])].join(", ");
      throw answerError(`The advisor for ${HOST_NAMES[app]} must be one of: ${allowed}`);
    }
    if (!isEnabled(config, entry.advisor)) {
      throw answerError(`${HOST_NAMES[app]} uses ${entry.advisor} as its advisor, but ${entry.advisor} is off.`);
    }
  }

  if (answers.codePreference) {
    const off = answers.codePreference.filter(tool => !isEnabled(config, tool));
    if (off.length) throw answerError(`codePreference names tools that are off: ${off.join(", ")}`);
    config.codePreference = answers.codePreference;
  } else {
    // Keep the saved order, drop tools that are off and add newly enabled ones. A new Command Code goes last.
    const kept = config.codePreference.filter(tool => isEnabled(config, tool));
    const added = [host, ...TOOLS.filter(tool => tool !== host)].filter(tool =>
      isEnabled(config, tool) && !kept.includes(tool) && !(existing && isEnabled(existing, tool)));
    const last = kept.at(-1) === "commandcode" ? [kept.pop()] : [];
    config.codePreference = [...kept, ...added, ...last];
  }
  if (!valid(config)) throw answerError("These answers don't make a valid configuration.");
  return config;
}

const tableFile = (dir, host) => join(dir, `workers-${host}.md`);

function configExists(file) {
  try {
    readFileSync(file);
    return true;
  } catch (error) {
    return error.code !== "ENOENT";
  }
}

export function save({ host, answers, dir = dataDir() }) {
  const file = join(dir, "config.json");
  const existing = loadConfig(dir);
  if (!existing && configExists(file)) {
    throw new SetupError(`The existing config is unreadable or invalid, so it was left alone: ${file}`);
  }
  const config = mergeAnswers(existing, host, answers);
  mkdirSync(join(dir, "lessons"), { recursive: true });
  writeAtomic(file, JSON.stringify(config, null, 2) + "\n");
  // The apps share one tool list, so refresh every table and drop those no longer needed.
  for (const app of APPS) {
    if (config.hosts[app]?.mode === "subagents") writeAtomic(tableFile(dir, app), workerTable(config, app));
    else rmSync(tableFile(dir, app), { force: true });
  }
  return { config, file, workers: config.hosts[host].mode === "subagents" ? tableFile(dir, host) : null };
}

// Worker table

const NORMAL = "medium, high for hard work";
const CODEX = [["a current Codex model", NORMAL]];
const GEMINI = [["Gemini Neon", NORMAL]];
const ADVISOR_WORKERS = {
  claude: [["Claude Sonnet", "medium"], ["Claude Opus", NORMAL]],
  codex: CODEX,
  agy: GEMINI,
};
const STRONGEST = {
  claude: [["Claude Opus", NORMAL]],
  codex: [["the strongest current Codex model", NORMAL]],
  agy: GEMINI,
};
const capital = text => text[0].toUpperCase() + text.slice(1);

export function workerTable(config, host) {
  const { advisor } = config.hosts[host];
  // Each option is a list of [worker, effort] pairs. Only enabled tools make it into the table.
  const pick = options => TOOLS.filter(tool => options[tool] && isEnabled(config, tool)).flatMap(tool => options[tool]);
  const main = { codex: CODEX, agy: GEMINI };
  const light = { ...main, claude: [["Claude Haiku or Sonnet", "medium"]] };
  const coding = { ...main, claude: [["Claude Sonnet", "medium"], ["Claude Opus for hard work", "low"]] };
  const commandcode = [["Command Code", "medium"]];
  // In the other apps the app's own subagents work too, on models read from the app.
  const isOwn = !ADVISORS.includes(host);
  const appName = host === "other" ? "this app" : HOST_NAMES[host];
  const own = (effort, detail = "") => isOwn ? [[`subagent in ${appName}${detail}`, effort]] : [];
  const strongest = isOwn && advisor === host
    ? [[`the strongest model available in ${appName}`, NORMAL]]
    : STRONGEST[advisor];
  const reviewers = [...pick(coding), ...own(NORMAL, " on a different model")];
  if (!isOwn && reviewers.length === 1) {
    reviewers.push([isEnabled(config, "codex") ? "another current Codex model" : "another Gemini model", NORMAL]);
  }

  const rows = [
    ["Architecture and planning", strongest],
    ["Security design and review", strongest],
    ["Find files or trace code", [...pick({ ...main, claude: [["Claude Haiku", "low"]] }), ...own("low")]],
    ["Research and documentation", [...pick(light), ...own("medium")]],
    ["Implement or fix code", [...pick(coding), ...own(NORMAL)]],
    ["UI and interaction design", [...pick(coding), ...own(NORMAL)]],
    ["Generate or edit images", pick({ ...main, codex: [["Codex with image generation", "medium"]] }),
      "Not available, offer an image brief"],
    ["Understand video or audio", pick({ ...main, codex: [["Codex with media tools", "medium"]] }),
      "Not available, ask for frames or a transcript"],
    ["Inspect screenshots and photos",
      [...pick({ ...main, claude: [["Claude Sonnet", "medium"]] }), ...own("medium", " with image input")]],
    ["Read a very large codebase", [...pick({
      ...main,
      claude: [["Claude Sonnet in focused passes", "medium"]],
      commandcode: [["Command Code with a long-context model", "medium"]],
    }), ...own("medium", " in focused passes")]],
    ["Tests and verification", [...pick({ ...light, commandcode }), ...own("medium")]],
    ["Code review outside security", reviewers, "A different tool or model from the author: "],
    ["Routine batch edits", [...pick({ ...light, commandcode }), ...own("medium")]],
    ["Verify and report the result", [["main session", "—"]]],
    ["Plan review and final check", advisor === host ? [["main session", "—"]] : ADVISOR_WORKERS[advisor], "Advisor: "],
  ];
  const lines = rows.map(([work, workers, note = ""]) => {
    if (!workers.length) return `| ${work} | ${note} | — |`;
    // A note ending in a colon introduces the workers. The others only apply when there are none.
    const who = (note.endsWith(": ") ? note : "") + workers.map(([name]) => name).join("; ");
    const same = new Set(workers.map(([, effort]) => effort)).size === 1;
    const effort = same ? workers[0][1] : workers.map(([name, level]) => `${name}: ${level}`).join("; ");
    return `| ${work} | ${capital(who)} | ${capital(effort)} |`;
  });
  return [
    `# Audra workers for ${HOST_NAMES[host]}`,
    "",
    "| Work | Who | Effort |",
    "|---|---|---|",
    ...lines,
    "",
    "The order in a cell isn't a ranking. Pick the best fit with enough quota. `codePreference` breaks ties.",
    "",
    ...(isOwn ? [
      "Read the subagent models from the app and never guess an ID. Without subagents, do that work in the main session.",
      "",
    ] : []),
  ].join("\n");
}

function readAnswers(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw answerError(`Can't read JSON answers from ${file}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "help") return USAGE;
  if (args.command === "check") return JSON.stringify(await check(), null, 2);
  if (args.command === "save") {
    const { config, file, workers } = save({ host: args.host, answers: readAnswers(args.input) });
    if (!workers) return `Config: ${file}`;
    return `Config: ${file}\nWorker table: ${workers}\n\n${workerTable(config, args.host).trimEnd()}`;
  }
  const config = loadConfig();
  if (!config) throw new SetupError("No valid config. Run Audra setup first.");
  const entry = config.hosts?.[args.host];
  if (!entry) throw new SetupError(`Audra isn't set up for ${HOST_NAMES[args.host]} yet. Run setup there first.`);
  if (entry.mode === "single") throw new SetupError(`${HOST_NAMES[args.host]} is in single mode, so it has no worker table.`);
  return workerTable(config, args.host).trimEnd();
}

// Importing the module doesn't run the command line.
if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))
) {
  main().then(
    output => { process.stdout.write(output + "\n"); },
    error => {
      process.stderr.write((error?.message ?? String(error)) + "\n");
      process.exitCode = error instanceof SetupError ? error.code : 1;
    }
  );
}
