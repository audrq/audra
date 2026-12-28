// Requires running scripts/quota.mjs on its own within the last 30 minutes before delegating.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { delegates, findCommand, isClaudePrint } from "./plan-gate.mjs";
import { runHook } from "./lib/run.mjs";

const EXEMPT_AGENTS = new Set(["web-fetch", "claude-code-guide", "statusline-setup"]);
const NODE_VAL_FLAGS = new Set([
  "-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions",
  "--env-file", "--env-file-if-exists", "--inspect", "--inspect-brk", "--inspect-port",
  "--max-old-space-size", "--max-http-header-size", "--redirect-warnings", "--diagnostic-dir",
  "--report-directory", "--report-filename", "--title", "--cpu-prof-dir", "--cpu-prof-name",
  "--heap-prof-dir", "--heap-prof-name", "--heapsnapshot-near-heap-limit", "--input-type",
  "--allow-fs-read", "--allow-fs-write", "--watch-path", "--test-name-pattern",
  "--test-reporter", "--test-reporter-destination", "--v8-pool-size",
]);
const NODE_NON_EXEC_FLAGS = new Set([
  "--check", "-c", "-e", "--eval", "-p", "--print", "-h", "--help", "-v", "--version",
]);
const TTL_MS = 30 * 60_000;
const CLEANUP_MS = 24 * 60 * 60_000;
const script = fileURLToPath(new URL("../scripts/quota.mjs", import.meta.url));
const CHECK_REASON =
  `No quota check in this session in the last 30 minutes. Run \`node "${script}"\` first, ` +
  `assign the task to a tool with remaining capacity, then retry.`;
const COMBINED_REASON =
  `Cannot check remaining capacity and delegate in the same command. Run \`node "${script}"\` on its own first, ` +
  `then assign the task to a tool with remaining capacity.`;

const stateDir = () => process.env.AUDRA_STATE || join(tmpdir(), "audra");
const hash = value => createHash("sha256").update(value).digest("hex").slice(0, 24);
const stampPath = session => join(stateDir(), hash(session) + ".quota");

export function isQuotaCommand(prog, args) {
  if (prog !== "node") return false;
  let i = 0;
  while (i < args.length) {
    const arg = args[i];
    if (arg === "--") { i++; break; }
    if (NODE_NON_EXEC_FLAGS.has(arg)) return false;
    if (NODE_VAL_FLAGS.has(arg)) { i += 2; continue; }
    if (arg.startsWith("-")) { i++; continue; }
    break;
  }
  if (i >= args.length) return false;
  const target = args[i].replace(/\\/g, "/").toLowerCase();
  if (!/(?:^|\/)quota\.mjs$/.test(target)) return false;
  return !args.slice(i + 1).some(arg => arg.startsWith("-") && arg !== "--json");
}

function isDelegationCall(prog, args) {
  if (prog === "claude") return isClaudePrint(args);
  return delegates(prog, args);
}

function cleanup(dir, now) {
  const cutoff = now - CLEANUP_MS;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[a-f0-9]{24}\.quota(?:\.\d+\.tmp)?$/.test(entry.name)) continue;
    const file = join(dir, entry.name);
    try {
      if (statSync(file).mtimeMs < cutoff) unlinkSync(file);
    } catch {}
  }
}

function hasRecentStamp(session, now) {
  try {
    const data = JSON.parse(readFileSync(stampPath(session), "utf8").replace(/^\uFEFF/, ""));
    const t = data?.checkedAt;
    return Number.isFinite(t) && t <= now && now - t < TTL_MS;
  } catch {
    return false;
  }
}

function writeStamp(session, now) {
  const dir = stateDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = stampPath(session);
  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify({ checkedAt: now }), { mode: 0o600 });
    renameSync(temp, file);
  } finally {
    try { unlinkSync(temp); } catch {}
  }
  try { cleanup(dir, now); } catch {}
}

function deny(permissionDecisionReason) {
  return { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason };
}

function check(event, config) {
  if (!config.quotaCheck || event.hook_event_name !== "PreToolUse") return;
  const { session_id: session, tool_name: tool, tool_input: input } = event;
  if (typeof session !== "string" || !session.trim() || !input || typeof input !== "object") return;

  const now = Date.now();
  if (tool === "Agent") {
    if (EXEMPT_AGENTS.has(input.subagent_type)) return;
    return hasRecentStamp(session, now) ? undefined : deny(CHECK_REASON);
  }

  if (tool === "Bash" || tool === "PowerShell") {
    if (typeof input.command !== "string" || !input.command.trim()) return;
    let checksQuota = false;
    let delegating = false;
    findCommand(input.command, (prog, args) => {
      if (isQuotaCommand(prog, args)) checksQuota = true;
      else if (isDelegationCall(prog, args)) delegating = true;
      return checksQuota && delegating;
    });
    if (checksQuota && delegating) return deny(COMBINED_REASON);
    if (checksQuota) {
      writeStamp(session, now);
      return;
    }
    if (delegating) return hasRecentStamp(session, now) ? undefined : deny(CHECK_REASON);
  }
}

await runHook(import.meta.url, check);
