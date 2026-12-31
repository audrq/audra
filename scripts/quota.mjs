#!/usr/bin/env node
// Reads remaining capacity across enabled tools in parallel without guessing or leaking details.
// Exit codes: 0 done, 2 bad arguments.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isEnabled, loadConfig } from "../hooks/lib/config.mjs";
import { SAFE_DIR, envValue, windowsProgram } from "./programs.mjs";

const USAGE = `Usage:
  node quota.mjs [--json]`;
const TIMEOUT_MS = 20_000;
const FIVE_HOUR_LOW = 15;
const WEEKLY_LOW = 10;
const ANSI_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_INDEX = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
// Nested session variables that block or couple a child Claude invocation, while keeping config and auth intact.
const NESTED_SESSION_VARS = new Set([
  "CLAUDECODE",
  "CLAUDE_SESSION_ID",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_PARENT_SESSION_ID",
  "CLAUDE_CODE_SSE_PORT",
  "CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL",
  "CLAUDE_CODE_TASK_LIST_ID",
  "CLAUDE_CODE_TEAM_NAME",
  "CLAUDE_CODE_AGENT_ID",
  "CLAUDE_CODE_AGENT_NAME",
  "CLAUDE_CODE_AGENT_TYPE",
  "CLAUDE_CODE_IS_SUBAGENT",
  "CLAUDE_CODE_PARENT_PID",
  "CLAUDE_CODE_SUBPROCESS",
  "CLAUDE_AGENT_SDK_VERSION",
]);

export class QuotaError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

const argError = message => new QuotaError(`${message}\n${USAGE}`, 2);
const stripAnsi = text => String(text ?? "").replace(ANSI_RE, "");
const clampPercent = value => Math.max(0, Math.min(100, Math.round(value)));
const isLowWindow = (kind, remaining) => (kind === "fiveHour" ? remaining < FIVE_HOUR_LOW : remaining < WEEKLY_LOW);
const unavailable = (reason = null, extra = {}) => ({
  status: "unavailable",
  reason,
  fiveHour: null,
  weekly: null,
  low: false,
  ...extra,
});
const isFile = file => Boolean(statSync(file, { throwIfNoEntry: false })?.isFile());

export function parseArgs(argv) {
  const args = { json: false, help: false };
  for (const flag of argv) {
    if (flag === "--json") args.json = true;
    else if (flag === "-h" || flag === "--help") args.help = true;
    else throw argError(`Unknown option: ${flag}`);
  }
  return args;
}

// Executable and environment helpers

export function resolveExe(name, env = process.env) {
  if (/[\\/]/.test(name)) {
    if (process.platform === "win32" && !isFile(name) && !/\.[a-z0-9]+$/i.test(name)) {
      for (const ext of [".exe", ".cmd", ".bat"]) {
        if (isFile(name + ext)) return name + ext;
      }
    }
    return name;
  }
  if (process.platform === "win32") {
    const pathVal = envValue(env, "PATH");
    const exts = /\.[a-z0-9]+$/i.test(name) ? [""] : [".exe", ".cmd", ".bat"];
    for (const rawDir of pathVal.split(delimiter)) {
      const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
      // A relative entry depends on the folder this runs in, which may be a project.
      if (!isAbsolute(dir)) continue;
      for (const ext of exts) {
        const candidate = join(dir, name + ext);
        if (isFile(candidate)) return candidate;
      }
    }
  }
  return name;
}

export function claudeBin(env = process.env) {
  const override = env.AUDRA_CLAUDE_BIN?.trim();
  if (override) return resolveExe(override, env);
  const execPath = env.CLAUDE_CODE_EXECPATH?.trim();
  if (execPath && isFile(execPath)) return execPath;
  return resolveExe("claude", env);
}

export function agyBin(env = process.env) {
  const override = env.AUDRA_AGY_BIN?.trim();
  if (override) return resolveExe(override, env);
  if (env.LOCALAPPDATA) {
    const candidate = join(env.LOCALAPPDATA, "agy", "bin", "agy.exe");
    if (isFile(candidate)) return candidate;
  }
  return resolveExe("agy", env);
}

export function claudeEnv(base = process.env) {
  const clean = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    if (NESTED_SESSION_VARS.has(key.toUpperCase())) continue;
    clean[key] = value;
  }
  return clean;
}

// Date and time helpers

function dateParts(date, timeZone) {
  if (!timeZone) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
    };
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = type => Number(parts.find(p => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24, minute: get("minute") };
}

function zonedDate(year, month, day, hour, minute, timeZone) {
  if (!timeZone) return new Date(year, month - 1, day, hour, minute, 0, 0);
  try {
    const target = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    const p1 = dateParts(new Date(target), timeZone);
    const guess = target - (Date.UTC(p1.year, p1.month - 1, p1.day, p1.hour, p1.minute) - target);
    const p2 = dateParts(new Date(guess), timeZone);
    return new Date(target - (Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute) - guess));
  } catch {
    return new Date(year, month - 1, day, hour, minute, 0, 0);
  }
}

export function parseClaudeReset(text, now = new Date()) {
  if (typeof text !== "string") return null;
  let raw = text.trim();
  if (!raw) return null;

  const rel = raw.match(/^in\s+(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?$/i);
  if (rel && (rel[1] || rel[2])) {
    const minutes = Number(rel[1] ?? 0) * 60 + Number(rel[2] ?? 0);
    return new Date(now.getTime() + minutes * 60_000).toISOString();
  }

  let timeZone;
  const tzMatch = raw.match(/\s*\(([^()]+)\)\s*$/);
  if (tzMatch) {
    timeZone = tzMatch[1].trim();
    raw = raw.slice(0, tzMatch.index).trim();
  }

  const m = raw.match(
    /^(?:([A-Za-z]{3,9})\s+(\d{1,2})(?:,?\s+(\d{4}))?(?:,?\s*|\s+at\s+))?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i
  );
  if (!m) return null;

  const [, monthName, dayStr, yearStr, hourStr, minStr, ampm] = m;
  let hour = Number(hourStr);
  const minute = Number(minStr ?? 0);
  if (minute > 59) return null;
  if (ampm) {
    if (hour < 1 || hour > 12) return null;
    hour = ampm.toLowerCase() === "am" ? (hour === 12 ? 0 : hour) : (hour === 12 ? 12 : hour + 12);
  } else if (hour > 23) {
    return null;
  }

  let nowParts;
  try {
    nowParts = dateParts(now, timeZone);
  } catch {
    timeZone = undefined;
    nowParts = dateParts(now);
  }

  if (monthName) {
    const month = MONTH_INDEX[monthName.slice(0, 3).toLowerCase()];
    const day = Number(dayStr);
    if (!month || day < 1 || day > 31) return null;
    const year = yearStr ? Number(yearStr) : nowParts.year;
    let date = zonedDate(year, month, day, hour, minute, timeZone);
    if (!yearStr && date.getTime() < now.getTime() - 24 * 3600_000) {
      date = zonedDate(year + 1, month, day, hour, minute, timeZone);
    }
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  let date = zonedDate(nowParts.year, nowParts.month, nowParts.day, hour, minute, timeZone);
  if (date.getTime() < now.getTime()) {
    const next = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + 1));
    date = zonedDate(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), hour, minute, timeZone);
  }
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// Parsers

export function parseClaudeOutput(text, now = new Date()) {
  const clean = stripAnsi(text);
  let fiveHour = null;
  let weekly = null;
  const models = [];

  for (const line of clean.split(/\r?\n/)) {
    if (/^\s*what'?s\s+contributing\b/i.test(line)) break;

    const session = line.match(/^\s*Current\s+session\s*:\s*(\d+(?:\.\d+)?)\s*%\s*used\b(.*)$/i);
    if (session) {
      const remaining = clampPercent(100 - Number(session[1]));
      const resetMatch = session[2].match(/\bresets\s+([^·•]+)/i);
      fiveHour = {
        remaining,
        resetsAt: resetMatch ? parseClaudeReset(resetMatch[1], now) : null,
        low: isLowWindow("fiveHour", remaining),
      };
      continue;
    }

    const week = line.match(/^\s*Current\s+week(?:\s*\(([^)]+)\))?\s*:\s*(\d+(?:\.\d+)?)\s*%\s*used\b(.*)$/i);
    if (week) {
      const label = week[1]?.trim() ?? "";
      const remaining = clampPercent(100 - Number(week[2]));
      const resetMatch = week[3].match(/\bresets\s+([^·•]+)/i);
      const resetsAt = resetMatch ? parseClaudeReset(resetMatch[1], now) : null;
      if (!label || /^all\s+models$/i.test(label)) {
        weekly = { remaining, resetsAt, low: isLowWindow("weekly", remaining) };
      } else {
        const name = label.replace(/\s+only$/i, "").trim();
        if (name && !name.includes("@") && /^[A-Za-z0-9 ._+-]{1,40}$/.test(name)) {
          models.push({ name, remaining, resetsAt, low: isLowWindow("weekly", remaining) });
        }
      }
    }
  }

  if (!fiveHour && !weekly && models.length === 0) return unavailable(null, { models: [] });
  return {
    status: "ok",
    reason: null,
    fiveHour,
    weekly,
    models,
    low: Boolean(fiveHour?.low || weekly?.low),
  };
}

export function parseAgyOutput(text) {
  const clean = stripAnsi(text);
  const groups = {
    agyGemini: { fiveHour: null, weekly: null },
    agyClaudeGpt: { fiveHour: null, weekly: null },
  };

  for (const line of clean.split(/\r?\n/)) {
    const cols = line.split("\t").map(s => s.trim());
    if (cols.length < 3) continue;
    const pct = cols[2].match(/^(\d+(?:\.\d+)?)\s*%$/);
    if (!pct) continue;

    const groupName = cols[0].toLowerCase();
    let target = null;
    if (groupName.includes("claude") || groupName.includes("gpt")) target = groups.agyClaudeGpt;
    else if (groupName.includes("gemini")) target = groups.agyGemini;
    if (!target) continue;

    const metric = cols[1].toLowerCase();
    let kind = null;
    if (/five\s*hour|\b5\s*h\b|\bsession\b/.test(metric)) kind = "fiveHour";
    else if (/week/.test(metric)) kind = "weekly";
    if (!kind) continue;

    const remaining = clampPercent(Number(pct[1]));
    const ms = cols[3] ? Date.parse(cols[3]) : NaN;
    target[kind] = {
      remaining,
      resetsAt: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
      low: isLowWindow(kind, remaining),
    };
  }

  const finish = g => (g.fiveHour || g.weekly
    ? { status: "ok", reason: null, fiveHour: g.fiveHour, weekly: g.weekly, low: Boolean(g.fiveHour?.low || g.weekly?.low) }
    : unavailable());

  return { agyGemini: finish(groups.agyGemini), agyClaudeGpt: finish(groups.agyClaudeGpt) };
}

function parseTimestamp(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value < 1e12 ? value * 1000 : value).toISOString();
  }
  return null;
}

export function parseCodexRecord(jsonlText, { now = new Date(), fileTime = null } = {}) {
  if (typeof jsonlText !== "string" || !jsonlText) return unavailable(null, { recordedAt: null });

  let lastLimits = null;
  let lastTime = null;
  for (const line of jsonlText.split(/\r?\n/)) {
    if (!line.includes("rate_limits")) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const rl = row?.payload?.rate_limits ?? row?.rate_limits;
    if (!rl || typeof rl !== "object") continue;
    lastLimits = rl;
    lastTime = parseTimestamp(row.timestamp) ?? parseTimestamp(row.payload?.timestamp) ?? lastTime;
  }

  if (!lastLimits) return unavailable(null, { recordedAt: null });
  const recordedAt = lastTime ?? parseTimestamp(fileTime);
  const windows = [
    ["primary", lastLimits.primary],
    ["secondary", lastLimits.secondary],
  ].filter(([, w]) => w && typeof w === "object" && Number.isFinite(w.used_percent));

  if (windows.length === 0) return unavailable(null, { recordedAt: null });

  let fiveHour = null;
  let weekly = null;
  let staleCount = 0;

  for (const [key, w] of windows) {
    const resetMs = Number.isFinite(w.resets_at) ? w.resets_at * 1000 : null;
    if (resetMs !== null && resetMs <= now.getTime()) {
      staleCount++;
      continue;
    }
    const kind = Number.isFinite(w.window_minutes)
      ? (w.window_minutes <= 600 ? "fiveHour" : "weekly")
      : (key === "primary" ? "fiveHour" : "weekly");
    const remaining = clampPercent(100 - w.used_percent);
    const entry = {
      remaining,
      resetsAt: resetMs !== null ? new Date(resetMs).toISOString() : null,
      low: isLowWindow(kind, remaining),
    };
    if (kind === "fiveHour") fiveHour = entry;
    else weekly = entry;
  }

  if (!fiveHour && !weekly) {
    return unavailable(staleCount > 0 ? "stale record" : null, { recordedAt });
  }
  return {
    status: "ok",
    reason: null,
    recordedAt,
    fiveHour,
    weekly,
    low: Boolean(fiveHour?.low || weekly?.low),
  };
}

function newestJsonl(rootDir) {
  let newest = null;
  const stack = [rootDir];
  while (stack.length > 0) {
    const folder = stack.pop();
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(folder, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".jsonl")) {
        let info;
        try {
          info = statSync(full);
        } catch {
          continue;
        }
        if (!newest || info.mtimeMs > newest.mtimeMs || (info.mtimeMs === newest.mtimeMs && full > newest.file)) {
          newest = { file: full, mtimeMs: info.mtimeMs };
        }
      }
    }
  }
  return newest;
}

export function readCodexQuota(sessionsDir, now = new Date()) {
  const newest = newestJsonl(sessionsDir);
  if (!newest) return unavailable(null, { recordedAt: null });
  try {
    return parseCodexRecord(readFileSync(newest.file, "utf8"), { now, fileTime: new Date(newest.mtimeMs) });
  } catch {
    return unavailable(null, { recordedAt: null });
  }
}

// Formatting

const two = n => String(n).padStart(2, "0");

function timeText(date, timeZone) {
  const p = dateParts(date, timeZone);
  return `${two(p.hour)}:${two(p.minute)}`;
}

function dateTimeText(date, timeZone) {
  const p = dateParts(date, timeZone);
  return `${MONTHS[p.month - 1]} ${p.day}, ${two(p.hour)}:${two(p.minute)}`;
}

function recordedText(iso, now, timeZone) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const a = dateParts(date, timeZone);
  const b = dateParts(now, timeZone);
  const sameDay = a.year === b.year && a.month === b.month && a.day === b.day;
  return sameDay ? timeText(date, timeZone) : dateTimeText(date, timeZone);
}

function formatLine(label, entry, now, timeZone) {
  if (!entry || entry.status !== "ok") {
    return `${label}: unavailable${entry?.reason ? ` (${entry.reason})` : ""}`;
  }
  const parts = [];
  if (entry.fiveHour) {
    let s = `5-hour ${entry.fiveHour.remaining}%`;
    if (entry.fiveHour.resetsAt) {
      const date = new Date(entry.fiveHour.resetsAt);
      if (!Number.isNaN(date.getTime())) s += ` (resets ${timeText(date, timeZone)})`;
    }
    parts.push(s);
  }
  if (entry.weekly) {
    let s = `weekly ${entry.weekly.remaining}%`;
    if (entry.weekly.resetsAt) {
      const date = new Date(entry.weekly.resetsAt);
      if (!Number.isNaN(date.getTime())) {
        const formatted = dateTimeText(date, timeZone);
        s += parts.length === 0 ? ` (resets ${formatted})` : ` (${formatted})`;
      }
    }
    parts.push(s);
  }
  for (const model of entry.models ?? []) {
    let s = `${model.name} weekly ${model.remaining}%`;
    if (model.resetsAt) {
      const date = new Date(model.resetsAt);
      if (!Number.isNaN(date.getTime())) s += ` (${dateTimeText(date, timeZone)})`;
    }
    parts.push(s);
  }
  if (entry.recordedAt) {
    const rec = recordedText(entry.recordedAt, now, timeZone);
    if (rec) parts.push(`recorded ${rec}`);
  }
  if (!parts.length) return `${label}: unavailable`;
  const low = entry.low || entry.fiveHour?.low || entry.weekly?.low ? " LOW" : "";
  return `${label}: ${parts.join(", ")}${low}`;
}

const TOOL_LABELS = [
  ["claude", "Claude"],
  ["agyGemini", "Antigravity (Gemini)"],
  ["agyClaudeGpt", "Antigravity (Claude and GPT)"],
  ["codex", "Codex"],
  ["commandcode", "Command Code"],
];

export function formatReport(data, { now = new Date(), timeZone } = {}) {
  const ref = data?.checkedAt ? new Date(data.checkedAt) : now;
  const base = Number.isNaN(ref.getTime()) ? now : ref;
  const lines = [`Quota remaining at ${timeText(base, timeZone)}`];
  const tools = data?.tools ?? {};
  for (const [key, label] of TOOL_LABELS) {
    if (Object.hasOwn(tools, key)) lines.push(formatLine(label, tools[key], base, timeZone));
  }
  return lines.join("\n");
}

// Subprocess execution and aggregation

export function runCommand(exe, args, { env = process.env, timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise(resolve => {
    if (/[\r\n\0]/.test(exe) || args.some(a => /[\r\n\0]/.test(a))) {
      resolve({ ok: false, stdout: "", stderr: "" });
      return;
    }
    if (process.platform === "win32") {
      // resolveExe found nothing in PATH, so Windows could only find it in the temp folder.
      if (!/[\\/]/.test(exe)) {
        resolve({ ok: false, stdout: "", stderr: "" });
        return;
      }
      // A .cmd file often starts node by its bare name, and cmd would look for that in the temp folder first.
      env = { ...env, NoDefaultCurrentDirectoryInExePath: "1" };
    }

    let child;
    try {
      if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(exe)) {
        if (/["<>|%]/.test(exe) || args.some(a => /["<>|&^%!]/.test(a))) {
          resolve({ ok: false, stdout: "", stderr: "" });
          return;
        }
        const cmd = envValue(env, "ComSpec") || windowsProgram("cmd.exe", env);
        const line = `""${exe}" ${args.map(a => `"${a}"`).join(" ")}"`;
        child = spawn(cmd, ["/d", "/v:off", "/s", "/c", line], {
          env, cwd: tmpdir(), windowsHide: true, shell: false, windowsVerbatimArguments: true,
        });
      } else {
        child = spawn(exe, args, { env, cwd: tmpdir(), windowsHide: true, shell: false });
      }
    } catch {
      resolve({ ok: false, stdout: "", stderr: "" });
      return;
    }

    let stdout = "";
    let stderr = "";
    let done = false;
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });

    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        if (process.platform === "win32" && child.pid) {
          const killed = spawnSync(windowsProgram("taskkill.exe"), ["/T", "/F", "/PID", String(child.pid)],
            { cwd: SAFE_DIR, windowsHide: true });
          if (killed.error || killed.status !== 0) child.kill();
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        try { child.kill(); } catch {}
      }
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      finish({ ok: false, stdout: "", stderr: "" });
    }, timeoutMs);

    child.on("error", () => finish({ ok: false, stdout: "", stderr: "" }));
    child.on("close", code => finish({ ok: code === 0, code, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end();
  });
}

async function readClaudeQuota(exe, env, now, run, timeoutMs) {
  const result = await run(exe, ["-p", "/usage"], { env, timeoutMs });
  const first = parseClaudeOutput(result.stdout, now);
  if (first.status === "ok") return first;
  if (result.stderr) {
    const second = parseClaudeOutput(result.stderr, now);
    if (second.status === "ok") return second;
  }
  return unavailable(null, { models: [] });
}

async function readAgyQuota(exe, env, run, timeoutMs) {
  const result = await run(exe, ["usage"], { env, timeoutMs });
  const first = parseAgyOutput(result.stdout);
  if (first.agyGemini.status === "ok" || first.agyClaudeGpt.status === "ok") return first;
  if (result.stderr) {
    const second = parseAgyOutput(result.stderr);
    if (second.agyGemini.status === "ok" || second.agyClaudeGpt.status === "ok") return second;
  }
  return { agyGemini: unavailable(), agyClaudeGpt: unavailable() };
}

export async function readQuotas({
  config = loadConfig(),
  now = new Date(),
  run = runCommand,
  codexDir,
  timeoutMs = TIMEOUT_MS,
  env = process.env,
} = {}) {
  const enabled = config?.tools ?? {};
  const tasks = {};
  if (isEnabled(config, "claude")) {
    tasks.claude = readClaudeQuota(claudeBin(env), claudeEnv(env), now, run, timeoutMs)
      .catch(() => unavailable(null, { models: [] }));
  }
  if (enabled.agy) {
    tasks.agy = readAgyQuota(agyBin(env), env, run, timeoutMs)
      .catch(() => ({ agyGemini: unavailable(), agyClaudeGpt: unavailable() }));
  }
  if (enabled.codex) {
    const sessionsDir = join(codexDir ?? env.AUDRA_CODEX_DIR ?? env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions");
    tasks.codex = Promise.resolve()
      .then(() => readCodexQuota(sessionsDir, now))
      .catch(() => unavailable(null, { recordedAt: null }));
  }

  const [claude, agy, codex] = await Promise.all([
    tasks.claude ?? null,
    tasks.agy ?? null,
    tasks.codex ?? null,
  ]);

  const tools = {};
  if (claude) tools.claude = claude;
  if (enabled.agy) {
    tools.agyGemini = agy.agyGemini;
    tools.agyClaudeGpt = agy.agyClaudeGpt;
  }
  if (enabled.codex) tools.codex = codex;
  if (enabled.commandcode) tools.commandcode = unavailable();

  return { checkedAt: now.toISOString(), tools };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(USAGE + "\n");
    return 0;
  }
  const data = await readQuotas();
  const output = args.json ? JSON.stringify(data, null, 2) : formatReport(data);
  process.stdout.write(output + "\n");
  return 0;
}

// Importing the module doesn't run the command line.
if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))
) {
  main().then(
    code => { process.exitCode = code; },
    error => {
      process.stderr.write((error?.message ?? String(error)) + "\n");
      process.exitCode = error instanceof QuotaError ? error.code : 0;
    }
  );
}
