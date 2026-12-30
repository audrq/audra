import { readFileSync } from "node:fs";
import { runHook } from "./lib/run.mjs";

const skillNames = new Set(["audra:plan", "audra-plan"]);
const commandTag = /<command-name>\/?audra[:-]plan<\/command-name>/;

function isPlanCommand(text) {
  return typeof text === "string" && text.trimStart().startsWith("<command-") && commandTag.test(text);
}

// Only count actual skill calls and slash commands in the current main context.
export function audraLoaded(transcript) {
  if (typeof transcript !== "string") return false;
  let loaded = false;
  for (const line of transcript.replace(/^\uFEFF/, "").split("\n")) {
    if (!line.includes("compact_boundary") && !line.includes("audra")) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || entry.isSidechain) continue;
    const content = entry.message?.content;
    if (entry.type === "system" && entry.subtype === "compact_boundary") {
      loaded = false;
    } else if (entry.type === "assistant" && Array.isArray(content)) {
      if (content.some(b => b?.type === "tool_use" && b.name === "Skill" && skillNames.has(b.input?.skill))) {
        loaded = true;
      }
    } else if (entry.type === "user") {
      if (isPlanCommand(content) || (Array.isArray(content) &&
          content.some(b => b?.type === "text" && isPlanCommand(b.text)))) {
        loaded = true;
      }
    }
  }
  return loaded;
}

const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "time"]);
const AGY_FLAGS = new Set(["-p", "--print", "--prompt", "-i", "--prompt-interactive"]);
const CMDC_FLAGS = new Set(["-p", "--print", "--prompt", "--yolo", "--cloud"]);
const CMDC_PROGS = new Set(["commandcode", "command-code", "cmdc", "cmd"]);
export const CODEX_VAL_FLAGS = new Set([
  "-c", "--config", "--enable", "--disable", "--remote", "--remote-auth-token-env",
  "--env", "-i", "--image", "-m", "--model", "--local-provider", "-p", "--profile",
  "-s", "--sandbox", "-C", "--cd", "--add-dir", "-a", "--ask-for-approval",
]);
const CODEX_NON_DELEGATING = new Set([
  "agents", "login", "logout", "mcp", "plugin", "app-server", "remote-control", "app",
  "completion", "update", "doctor", "sandbox", "debug", "resume", "queue", "archive",
  "delete", "unarchive", "fork", "exec-server", "features", "help",
]);
const HELP_FLAGS = new Set(["-h", "--help", "--version"]);
const PS_VAL_FLAGS = new Set([
  "-executionpolicy", "-ep", "-inputformat", "-if", "-outputformat", "-of",
  "-windowstyle", "-w", "-workingdirectory", "-wd", "-configurationname",
  "-custompipename", "-settingsfile",
]);

// Skip heredocs, PowerShell here-strings and comments. Join continued lines.
function preprocess(input) {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const heredocs = [];
  let psHereEnd = null;
  let quote = "";
  let out = "";

  for (let line of lines) {
    if (psHereEnd !== null) {
      if (!line.startsWith(psHereEnd)) continue;
      line = line.slice(2);
      psHereEnd = null;
    } else if (heredocs.length > 0 && !quote) {
      const hd = heredocs[0];
      const cand = hd.stripTabs ? line.replace(/^\t+/, "") : line;
      if (cand === hd.delim) heredocs.shift();
      continue;
    }

    let continued = false;
    let lineOut = "";

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];

      if (quote === "'") {
        lineOut += ch;
        if (ch === "'") quote = "";
        continue;
      }

      if (quote === '"') {
        if ((ch === "\\" || ch === "`") && i + 1 < line.length && (line[i + 1] === '"' || line[i + 1] === ch)) {
          lineOut += ch + line[i + 1];
          i++;
          continue;
        }
        if ((ch === "\\" || ch === "`") && i === line.length - 1 && (ch === "`" || !/[A-Za-z]:\\$/.test(line))) {
          continued = true;
          break;
        }
        lineOut += ch;
        if (ch === '"') quote = "";
        continue;
      }

      // A # at the start of an unquoted word starts a comment.
      if (ch === "#" && (i === 0 || /[\s;|&(){}]/.test(line[i - 1]))) break;

      // PowerShell here-string
      if (ch === "@" && (line[i + 1] === "'" || line[i + 1] === '"') && /^[ \t]*$/.test(line.slice(i + 2))) {
        psHereEnd = line[i + 1] + "@";
        lineOut += '""';
        break;
      }

      // Bash heredoc (exclude here-strings)
      if (ch === "<" && line[i - 1] !== "<" && line[i + 1] === "<" && line[i + 2] !== "<") {
        let j = i + 2;
        let stripTabs = false;
        if (line[j] === "-") {
          stripTabs = true;
          j++;
        }
        while (j < line.length && (line[j] === " " || line[j] === "\t")) j++;
        let delim = "";
        while (j < line.length && !/[\s;|&()<>]/.test(line[j])) {
          if (line[j] === "'" || line[j] === '"') {
            const q = line[j++];
            while (j < line.length && line[j] !== q) delim += line[j++];
            if (j < line.length) j++;
          } else if (line[j] === "\\" && j + 1 < line.length) {
            delim += line[j + 1];
            j += 2;
          } else {
            delim += line[j++];
          }
        }
        if (delim) {
          heredocs.push({ delim, stripTabs });
          lineOut += " ";
          i = j - 1;
          continue;
        }
      }

      // Line continuation
      if ((ch === "\\" || ch === "`") && i === line.length - 1 && (ch === "`" || !/[A-Za-z]:\\$/.test(line))) {
        continued = true;
        break;
      }

      if (ch === "'" || ch === '"') quote = ch;
      lineOut += ch;
    }

    out += lineOut;
    if (!continued && psHereEnd === null) out += "\n";
  }

  return out;
}

function findMatchingParen(str, openIdx) {
  let depth = 1;
  let q = "";
  for (let i = openIdx + 1; i < str.length; i++) {
    const ch = str[i];
    if (q === "'") {
      if (ch === "'") q = "";
    } else if (q === '"') {
      if ((ch === "\\" || ch === "`") && i + 1 < str.length && (str[i + 1] === '"' || str[i + 1] === ch)) {
        i++;
      } else if (ch === '"') {
        q = "";
      }
    } else {
      if ((ch === "\\" || ch === "`") && i + 1 < str.length && str[i + 1] === '"') i++;
      else if (ch === "'" || ch === '"') q = ch;
      else if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) return i;
    }
  }
  return -1;
}

// Returns simple commands in the order they run. A substitution inside double quotes is a { sub }
// part ahead of its command, and "(" and ")" parts mark where a subshell starts and ends.
function splitSimpleCommands(str) {
  const segments = [];
  let cur = "";
  let quote = "";
  let braceDepth = 0;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];

    if (quote === "'") {
      cur += ch;
      if (ch === "'") quote = "";
      continue;
    }

    if (quote === '"') {
      if ((ch === "\\" || ch === "`") && i + 1 < str.length && (str[i + 1] === '"' || str[i + 1] === ch)) {
        cur += ch + str[i + 1];
        i++;
        continue;
      }
      if (ch === "$" && str[i + 1] === "(" && (i === 0 || (str[i - 1] !== "\\" && str[i - 1] !== "`"))) {
        const end = findMatchingParen(str, i + 1);
        if (end !== -1) {
          segments.push({ sub: str.slice(i + 2, end) });
          cur += str.slice(i, end + 1);
          i = end;
          continue;
        }
      }
      cur += ch;
      if (ch === '"') quote = "";
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }

    // Keep variable expansions intact.
    if (braceDepth > 0) {
      cur += ch;
      if (ch === "{") braceDepth++;
      else if (ch === "}") braceDepth--;
      continue;
    }
    if (ch === "$" && str[i + 1] === "{") {
      braceDepth = 1;
      cur += "${";
      i++;
      continue;
    }

    if (ch === "$" && str[i + 1] === "(") {
      if (cur.trim()) segments.push(cur);
      segments.push("(");
      cur = "";
      i++;
      continue;
    }

    if (ch === "&") {
      if (str[i + 1] === "&") {
        if (cur.trim()) segments.push(cur);
        cur = "";
        i++;
        continue;
      }
      // Don't split redirections like 2>&1 or &>.
      if (str[i + 1] === ">" || (i > 0 && (str[i - 1] === ">" || str[i - 1] === "<"))) {
        cur += ch;
        continue;
      }
      if (cur.trim()) segments.push(cur);
      cur = "";
      continue;
    }

    if (ch === ";" || ch === "|" || ch === "\n" || ch === "(" || ch === ")" || ch === "{" || ch === "}") {
      if (ch === "|" && str[i + 1] === "|") i++;
      if (cur.trim()) segments.push(cur);
      if (ch === "(" || ch === ")") segments.push(ch);
      cur = "";
      continue;
    }

    cur += ch;
  }

  if (cur.trim()) segments.push(cur);
  return segments;
}

// Preserve Windows paths when removing quotes.
function tokenize(seg) {
  const tokens = [];
  let cur = "";
  let inTok = false;
  let quote = "";

  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote === "'") {
      if (ch === "'") quote = "";
      else cur += ch;
    } else if (quote === '"') {
      if (ch === "\\" && i + 1 < seg.length && seg[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === "\\" && i + 1 < seg.length && seg[i + 1] === "\\") {
        cur += "\\\\";
        i++;
      } else if (ch === "`" && i + 1 < seg.length && (seg[i + 1] === '"' || seg[i + 1] === "`")) {
        cur += seg[i + 1];
        i++;
      } else if (ch === '"') {
        quote = "";
      } else {
        cur += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inTok = true;
    } else if (/\s/.test(ch)) {
      if (inTok) {
        tokens.push(cur);
        cur = "";
        inTok = false;
      }
    } else {
      cur += ch;
      inTok = true;
    }
  }

  if (inTok) tokens.push(cur);
  return tokens;
}

function programName(token) {
  const parts = token.split(/[\\/]/);
  return (parts[parts.length - 1] || "").toLowerCase().replace(/\.(exe|cmd|ps1)$/, "");
}

function hasFlag(args, set) {
  for (const a of args) {
    if (set.has(a)) return true;
    if (a.startsWith("-")) {
      const eq = a.indexOf("=");
      if (eq > 0 && set.has(a.slice(0, eq))) return true;
    }
  }
  return false;
}

function hasHelpFlag(args) {
  return args.some((a) => HELP_FLAGS.has(a));
}

function isCodexDelegation(args) {
  if (hasHelpFlag(args) || args.includes("-V")) return false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") return !!args[i + 1]?.trim();
    if (CODEX_VAL_FLAGS.has(a)) { i++; continue; }
    if (a.startsWith("-")) continue;
    // The first positional argument may be a prompt or a subcommand.
    return !!a.trim() && !CODEX_NON_DELEGATING.has(a) && !a.startsWith("migrate-");
  }
  return false;
}

// Drops output redirections and empty stdin, which aren't part of the prompt.
function withoutRedirects(args) {
  const kept = [];
  for (let i = 0; i < args.length; i++) {
    if (/^(?:\d*|&)>>?$/.test(args[i])) i++;
    else if (args[i] === "<" && /^(?:\/dev\/null|nul)$/i.test(args[i + 1] ?? "")) i++;
    else if (!/^(?:\d*|&)>>?./.test(args[i]) && !/^<(?:\/dev\/null|nul)$/i.test(args[i])) kept.push(args[i]);
  }
  return kept;
}

export function isClaudePrint(args) {
  // After "--", words such as -h belong to the prompt.
  const end = args.indexOf("--");
  const flags = end < 0 ? args : args.slice(0, end);
  if (!flags.some(a => a === "-p" || a === "--print") || flags.some(a => a === "-h" || a === "--help")) {
    return false;
  }
  // A print call whose exact prompt is "/usage" only reads usage.
  const positional = [
    ...withoutRedirects(flags).filter(a => !a.startsWith("-")),
    ...(end < 0 ? [] : withoutRedirects(args.slice(end + 1))),
  ];
  return !(positional.length === 1 && positional[0].trim() === "/usage");
}

export function delegates(prog, args) {
  if (prog === "codex") return isCodexDelegation(args);
  if (prog === "agy") return !hasHelpFlag(args) && hasFlag(args, AGY_FLAGS);
  return CMDC_PROGS.has(prog) && !hasHelpFlag(args) && hasFlag(args, CMDC_FLAGS);
}

// A child shell or substitution gets the same "(" and ")" marks as a subshell.
function checkChild(command, depth, match) {
  match("(", []);
  const hit = checkCommand(command, depth, match);
  match(")", []);
  return hit;
}

function evalCommandRest(rest, depth, match) {
  if (rest.length === 0) return false;
  if (rest.length === 1) return checkChild(rest[0], depth + 1, match);
  // Other visitors follow folder changes, so they must see each command only once.
  if (match !== delegates) {
    return checkChild(rest.map(word => (/\s/.test(word) ? `"${word}"` : word)).join(" "), depth + 1, match);
  }
  return checkTokens(rest, depth + 1, match) || checkCommand(rest.join(" "), depth + 1, match);
}

function checkTokens(tokens, depth, match) {
  if (depth > 3 || tokens.length === 0) return false;

  let i = 0;
  // Skip assignments, keywords and wrappers.
  while (i < tokens.length) {
    const tok = tokens[i];
    const low = tok.toLowerCase();

    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      i++;
      continue;
    }
    if (tok.startsWith("$") && tokens[i + 1] === "=") {
      i += 2;
      continue;
    }
    if (KEYWORDS.has(low)) {
      i++;
      if (low === "time" && tokens[i] === "-p") i++;
      continue;
    }

    const prog = programName(tok);
    if (prog === "nohup") {
      i++;
      if (tokens[i] === "--") i++;
      continue;
    }
    if (prog === "winpty") {
      i++;
      while (i < tokens.length && tokens[i].startsWith("-")) {
        if (tokens[i++] === "--") break;
      }
      continue;
    }
    if (prog === "exec") {
      i++;
      while (i < tokens.length) {
        if (tokens[i] === "--") { i++; break; }
        if (tokens[i] === "-a") { i += 2; continue; }
        if (tokens[i].startsWith("-")) { i++; continue; }
        break;
      }
      continue;
    }
    if (prog === "command") {
      i++;
      while (i < tokens.length) {
        if (tokens[i] === "--") { i++; break; }
        if (tokens[i] === "-v" || tokens[i] === "-V") return false;
        if (tokens[i].startsWith("-")) { i++; continue; }
        break;
      }
      continue;
    }
    if (prog === "env") {
      i++;
      while (i < tokens.length) {
        const t = tokens[i];
        if (t === "--") { i++; break; }
        if (t === "-u" || t === "-C" || t === "-S" || t === "--unset" || t === "--chdir") {
          i += 2;
          continue;
        }
        if (t.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
          i++;
          continue;
        }
        break;
      }
      continue;
    }
    if (prog === "timeout") {
      i++;
      while (i < tokens.length) {
        const t = tokens[i];
        if (t === "--") { i++; break; }
        if (t === "-k" || t === "--kill-after" || t === "-s" || t === "--signal") {
          i += 2;
          continue;
        }
        if (t.startsWith("-")) { i++; continue; }
        break;
      }
      if (i < tokens.length) i++; // Skip the duration.
      continue;
    }
    if (prog === "start") {
      i++;
      while (i < tokens.length) {
        const t = tokens[i];
        const tl = t.toLowerCase();
        if (tl === "/d" || tl === "/node" || tl === "/affinity") {
          i += 2;
          continue;
        }
        if (t.startsWith("/") || t.startsWith("-") || t === "") {
          i++;
          continue;
        }
        break;
      }
      continue;
    }
    if (prog === "npx") {
      i++;
      while (i < tokens.length) {
        const t = tokens[i];
        if (t === "--") { i++; break; }
        if (t === "-y" || t === "--yes" || t === "-q" || t === "--quiet" || t === "--no" || t === "--no-install") {
          i++;
          continue;
        }
        break;
      }
      if (/^@openai\/codex@[^/\\]+$/.test(tokens[i])) {
        return match("codex", tokens.slice(i + 1));
      }
      continue;
    }

    break;
  }

  if (i >= tokens.length) return false;
  const prog = programName(tokens[i]);
  const args = tokens.slice(i + 1);

  if (prog === "cmd") {
    // Inspect the command passed to cmd /c.
    for (let j = 0; j < args.length; j++) {
      const a = args[j].toLowerCase();
      if (a === "/c") return evalCommandRest(args.slice(j + 1), depth, match);
      if (!a.startsWith("/")) break;
    }
  }

  if (prog === "bash" || prog === "sh" || prog === "zsh") {
    for (let j = 0; j < args.length; j++) {
      const a = args[j];
      if (HELP_FLAGS.has(a)) return false;
      if (a === "--") break;
      if (a === "-o" || a === "+o") { j++; continue; }
      if (/^-[a-z]*c[a-z]*$/i.test(a)) {
        let next = j + 1;
        if (args[next] === "--") next++;
        return next < args.length && checkChild(args[next], depth + 1, match);
      }
      if (!a.startsWith("-") && !a.startsWith("+")) break;
    }
    return false;
  }

  if (prog === "powershell" || prog === "pwsh") {
    for (let j = 0; j < args.length; j++) {
      const low = args[j].toLowerCase();
      if (HELP_FLAGS.has(low) || low === "-?") return false;
      if (low === "-f" || low === "-file") return false;
      if (PS_VAL_FLAGS.has(low)) { j++; continue; }
      if (/^-c(o(m(m(a(n(d)?)?)?)?)?)?$/.test(low)) {
        return evalCommandRest(args.slice(j + 1), depth, match);
      }
      if (!low.startsWith("-")) break;
    }
    return false;
  }

  return match(prog, args);
}

function checkCommand(command, depth, match) {
  if (depth > 3 || typeof command !== "string" || !command.trim()) return false;
  const cleaned = preprocess(command);
  for (const part of splitSimpleCommands(cleaned)) {
    const hit = typeof part === "string"
      ? checkTokens(tokenize(part), depth, match)
      : checkChild(part.sub, depth + 1, match);
    if (hit) return true;
  }
  return false;
}

// Unwraps shells and wrappers, then offers each program and its arguments to match until one is accepted.
export function findCommand(command, match) {
  return checkCommand(command, 0, match);
}

export function isDelegation(command) {
  return findCommand(command, delegates);
}

function deny(permissionDecisionReason) {
  return { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason };
}

function check(event, config) {
  if (event.hook_event_name !== "PreToolUse") return;
  const input = event.tool_input;
  if (!input || typeof input !== "object") return;
  if (event.tool_name === "Agent") {
    if (["web-fetch", "claude-code-guide"].includes(input.subagent_type)) return;
    if (config.requireAgentModel) {
      if (input.subagent_type === "fork") {
        return deny("A fork inherits the main model. Choose another agent type and set model explicitly.");
      }
      if (typeof input.model !== "string" || !input.model.trim()) {
        return deny("Set the Agent model explicitly, then retry.");
      }
      if (/(?:sonnet|haiku)/i.test(input.model) && typeof input.effort === "string" && /^(?:high|xhigh|max)$/i.test(input.effort.trim())) {
        return deny("Sonnet and Haiku run at medium effort at most. Choose a stronger model at a lower effort, such as opus at low, then retry.");
      }
    }
  } else {
    if (!config.planGate || !["Bash", "PowerShell"].includes(event.tool_name)) return;
    if (!isDelegation(input.command)) return;
  }

  if (!config.planGate || typeof event.transcript_path !== "string" || !event.transcript_path) return;
  if (!audraLoaded(readFileSync(event.transcript_path, "utf8"))) {
    return deny("Run /audra:plan before delegating. Choose a model and effort, then retry. Run the skill again after compaction.");
  }
}

await runHook(import.meta.url, check);
