// In a Git project, work that writes code needs the project card: first create it, then attach it to the task.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CARD_SECTION, cardPath, findProject } from "../scripts/project-card.mjs";
import { CODEX_VAL_FLAGS, delegates, findCommand } from "./plan-gate.mjs";
import { runHook } from "./lib/run.mjs";

const READ_ONLY_AGENTS = new Set(["Explore", "Plan", "claude-code-guide", "statusline-setup", "web-fetch"]);
const CD_COMMANDS = new Set(["cd", "chdir", "pushd", "set-location", "sl", "push-location"]);
const EXEC_VAL_FLAGS = new Set([
  ...CODEX_VAL_FLAGS, "-o", "--output-last-message", "--output-schema", "--color", "--effort",
]);
const MAX_BRIEF = 1024 * 1024;
const script = fileURLToPath(new URL("../scripts/project-card.mjs", import.meta.url));

// Expands ~ and, on Windows, Git Bash paths such as /d/work.
function localPath(path) {
  const expanded = path.replace(/^~(?=$|[\\/])/, () => homedir());
  return process.platform === "win32"
    ? expanded.replace(/^\/([a-z])(?=\/|$)/i, (_, drive) => drive.toUpperCase() + ":/")
    : expanded;
}

// A folder held in a variable can't be resolved, so the current one stays.
const folder = (from, path) => (!path || /[$%`]/.test(path) ? from : resolve(from, localPath(path)));

function option(args, names) {
  let value;
  for (let i = 0; i < args.length && args[i] !== "--"; i++) {
    const [name, ...rest] = args[i].split("=");
    if (names.includes(args[i])) value = args[++i];
    else if (rest.length && names.includes(name)) value = rest.join("=");
  }
  return value;
}

// Read-only runs, reviews and resumed sessions don't need a card.
function exemptCodex(args) {
  if (option(args, ["-s", "--sandbox"]) === "read-only") return true;
  const words = [];
  for (let i = 0; i < args.length && args[i] !== "--"; i++) {
    if (EXEC_VAL_FLAGS.has(args[i])) i++;
    else if (!args[i].startsWith("-")) words.push(args[i]);
  }
  if (words[0] === "exec" || words[0] === "e") words.shift();
  return words[0] === "review" || words[0] === "resume";
}

function writes(prog, args) {
  if (prog === "claude") {
    return args.some(a => a === "-p" || a === "--print") && !args.some(a => a === "-h" || a === "--help");
  }
  return delegates(prog, args) && !(prog === "codex" && exemptCodex(args));
}

// For each writing CLI call: the folder it works in and the shell's folder at that point.
function writers(command, cwd) {
  const found = [];
  let shell = cwd;
  findCommand(command, (prog, args) => {
    if (CD_COMMANDS.has(prog)) {
      // Skip flags and cmd's /d switch, but not a Git Bash path such as /d/work.
      shell = folder(shell, args.find(a => !a.startsWith("-") && a.toLowerCase() !== "/d"));
    } else if (writes(prog, args)) {
      const target = prog === "codex" ? option(args, ["-C", "--cd"]) : undefined;
      found.push({ dir: folder(shell, target), shell });
    }
    return false;
  });
  return found;
}

function mentions(text, file) {
  if (typeof text !== "string") return false;
  const clean = value => value.replace(/\\+/g, "/").replace(/\/{2,}/g, "/").toLowerCase();
  const home = clean(homedir());
  const short = value => clean(value).replaceAll(home, "~");
  return short(text).includes(short(file));
}

// Looks for the card section in any file the command names.
function namedFileHasCard(command, dir) {
  const quoted = [/"([^"\r\n]+)"/g, /'([^'\r\n]+)'/g]
    .flatMap(pattern => [...command.matchAll(pattern)].map(match => match[1]));
  let unresolved = false;
  for (const name of new Set([...quoted, ...command.split(/[\s"'<>|;&()=,]+/)])) {
    // Network shares are skipped so the hook never goes online.
    if (!name || /^[\\/]{2}/.test(name)) continue;
    if (/^(\$\{?[A-Za-z_]|%\w+%)/.test(name)) {
      unresolved = true;
      continue;
    }
    try {
      const file = resolve(dir, localPath(name));
      const info = statSync(file);
      if (info.isFile() && info.size <= MAX_BRIEF && readFileSync(file, "utf8").includes(CARD_SECTION)) {
        return { found: true };
      }
    } catch {
      // The word isn't a readable file.
    }
  }
  return { found: false, unresolved };
}

const noCard = dir =>
  `This project has no project card yet. Run /audra:introduce for "${dir}", add the card to the task, then retry.`;

function agentReason(input, cwd) {
  if (READ_ONLY_AGENTS.has(input.subagent_type)) return;
  const project = findProject(cwd);
  if (!project) return;
  const card = cardPath(project);
  if (!existsSync(card)) return noCard(cwd);
  if (!mentions(input.prompt, card)) {
    return `Add the project card to the task. Put this path in the Agent prompt and tell the agent to read it first: ${card}`;
  }
}

function commandReason(command, cwd) {
  if (typeof command !== "string") return;
  for (const { dir, shell } of writers(command, cwd)) {
    const project = findProject(dir);
    if (!project) continue;
    const card = cardPath(project);
    if (!existsSync(card)) return noCard(dir);
    if (command.includes(CARD_SECTION)) continue;
    const { found, unresolved } = namedFileHasCard(command, shell);
    if (found) continue;
    return `Add the project card to the task. Write a brief with it using node "${script}" brief --cwd "${dir}" ` +
      `--brief <task.md> --out <file outside the project> and pass that file, or include a "${CARD_SECTION}" ` +
      `section. Card: ${card}` + (unresolved ? ". The command uses a variable path, so write the file's full path." : "");
  }
}

function check(event, config) {
  if (!config.projectCards || event.hook_event_name !== "PreToolUse") return;
  const { tool_name: tool, tool_input: input, cwd } = event;
  if (!input || typeof input !== "object" || typeof cwd !== "string" || !cwd) return;
  let reason;
  if (tool === "Agent") reason = agentReason(input, cwd);
  else if (tool === "Bash" || tool === "PowerShell") reason = commandReason(input.command, cwd);
  if (reason) return { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason };
}

await runHook(import.meta.url, check);
