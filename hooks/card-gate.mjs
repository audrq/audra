// In a Git project, work that writes code needs the project card: first create it, then attach it to the task.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CARD_SECTION, cardPath, findProject, inside } from "../scripts/project-card.mjs";
import { CODEX_VAL_FLAGS, delegates, findCommand } from "./plan-gate.mjs";
import { runHook } from "./lib/run.mjs";

const READ_ONLY_AGENTS = new Set(["Explore", "Plan", "claude-code-guide", "statusline-setup", "web-fetch"]);
const CD_COMMANDS = new Set(["cd", "chdir", "set-location", "sl"]);
const PUSH_COMMANDS = new Set(["pushd", "push-location"]);
const POP_COMMANDS = new Set(["popd", "pop-location"]);
// These start the program in a folder the hook doesn't follow.
const MOVES_ELSEWHERE = [
  /\benv\s+(?:(?:-\w+|\w+=\S*)\s+)*(?:-C|--chdir)\b/,
  /\bstart\s+(?:[^;&|\r\n]*\s)?\/d\s/i,
  /\s-(?:WorkingDirectory|wd)\s/i,
];
const EXEC_VAL_FLAGS = new Set([
  ...CODEX_VAL_FLAGS, "-o", "--output-last-message", "--output-schema", "--color", "--effort",
]);
const MAX_BRIEF = 1024 * 1024;
const CARD_SCRIPT = /(^|[\\/])project-card\.mjs$/;
const script = fileURLToPath(new URL("../scripts/project-card.mjs", import.meta.url));

// Expands ~ and, on Windows, Git Bash paths such as /d/work and /tmp.
function localPath(path) {
  const expanded = path.replace(/^~(?=$|[\\/])/, () => homedir());
  return process.platform === "win32"
    ? expanded
      .replace(/^\/tmp(?=\/|$)/, () => tmpdir())
      .replace(/^\/([a-z])(?=\/|$)/i, (_, drive) => drive.toUpperCase() + ":/")
    : expanded;
}

// Null when the folder can't be worked out, as with a variable or "cd -".
function folder(from, path) {
  if (path === undefined) return from;
  if (path === "-" || /[$%`]/.test(path)) return null;
  const local = localPath(path);
  return from === null && !isAbsolute(local) ? null : resolve(from ?? "", local);
}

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
    // After "--", words such as -h belong to the prompt.
    const end = args.indexOf("--");
    const flags = end < 0 ? args : args.slice(0, end);
    return flags.some(a => a === "-p" || a === "--print") && !flags.some(a => a === "-h" || a === "--help");
  }
  return delegates(prog, args) && !(prog === "codex" && exemptCodex(args));
}

// For each writing CLI call: the folder it works in, the shell's folder at that point
// and the briefs the command has written by then.
function writers(command, cwd) {
  const found = [], briefs = [], subshells = [], pushed = [];
  let shell = cwd;
  findCommand(command, (prog, args) => {
    // Skip flags and cmd's /d switch, but not "cd -" or a Git Bash path such as /d/work.
    const target = args.find(a => a === "-" || (!a.startsWith("-") && a.toLowerCase() !== "/d"));
    if (prog === "(") {
      subshells.push(shell);
    } else if (prog === ")") {
      if (subshells.length) shell = subshells.pop();
    } else if (CD_COMMANDS.has(prog)) {
      shell = prog === "cd" && target === undefined ? homedir() : folder(shell, target);
    } else if (PUSH_COMMANDS.has(prog)) {
      pushed.push(shell);
      shell = folder(shell, target);
    } else if (POP_COMMANDS.has(prog)) {
      if (pushed.length) shell = pushed.pop();
    } else if (args.some(a => CARD_SCRIPT.test(a)) && args.includes("brief")) {
      const out = option(args, ["--out"]);
      if (out) briefs.push(out);
    } else if (writes(prog, args)) {
      const moved = prog === "codex" ? option(args, ["-C", "--cd"]) : undefined;
      const dir = folder(shell, moved);
      if (dir !== null) found.push({ dir, shell, briefs: [...briefs] });
    }
    return false;
  });
  return found;
}

// A brief written and handed over in one command doesn't exist yet when the hook runs.
function handsOver(command, file) {
  const name = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const uses = command.match(new RegExp(`(?<=^|[\\s"'=<(])${name}(?=$|[\\s"')|;&>])`, "g"));
  return uses?.length > 1;
}

function mentions(text, file) {
  if (typeof text !== "string") return false;
  const clean = value => {
    let path = value.replace(/\\+/g, "/").replace(/\/{2,}/g, "/");
    // Git Bash writes C:/ as /c/. The /a/ in D:/a/ is a folder, not a drive.
    if (process.platform === "win32") path = path.replace(/(?<![\w.:~/-])\/([a-z])\//gi, "$1:/");
    return path.toLowerCase();
  };
  const home = clean(homedir());
  const short = value => clean(value).replaceAll(home, "~");
  return short(text).includes(short(file));
}

// Looks for the card section in the files the command names. Files in the project don't count,
// and neither does the card script, which contains the heading itself.
function namedFileHasCard(command, dir, project) {
  // Splitting at "$(" also finds the quoted path in "$(cat "my brief.md")".
  const quoted = command.split("$(").flatMap(piece => [/"([^"\r\n]+)"/g, /'([^'\r\n]+)'/g]
    .flatMap(pattern => [...piece.matchAll(pattern)].map(match => match[1])));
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
      if (info.isFile() && info.size <= MAX_BRIEF && !CARD_SCRIPT.test(file) &&
          !inside(project.root, file) && !inside(project.main, file) &&
          readFileSync(file, "utf8").includes(CARD_SECTION)) {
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
  // A resumed agent got the card when it started.
  if (READ_ONLY_AGENTS.has(input.subagent_type) || input.resume) return;
  const project = findProject(cwd);
  if (!project) return;
  const card = cardPath(project);
  if (!existsSync(card)) return noCard(cwd);
  if (!mentions(input.prompt, card)) {
    return `Add the project card to the task. Put this path in the Agent prompt and tell the agent to read it first: ${card}`;
  }
}

function commandReason(command, cwd) {
  if (typeof command !== "string" || MOVES_ELSEWHERE.some(pattern => pattern.test(command))) return;
  for (const { dir, shell, briefs } of writers(command, cwd)) {
    const project = findProject(dir);
    if (!project) continue;
    const card = cardPath(project);
    if (!existsSync(card)) return noCard(dir);
    // With an unknown shell folder, relative file names can't be checked.
    if (shell === null || command.includes(CARD_SECTION)) continue;
    if (briefs.some(file => handsOver(command, file))) continue;
    const { found, unresolved } = namedFileHasCard(command, shell, project);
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
