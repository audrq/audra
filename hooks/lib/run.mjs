import { realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.mjs";

// Other apps load these hooks too and set one of these. Codex sets PLUGIN_ROOT.
export const OTHER_APP_VARS = [
  "PLUGIN_ROOT", "CURSOR_PLUGIN_ROOT", "CURSOR_VERSION", "GROK_PLUGIN_ROOT", "GROK_HOOK_EVENT", "COPILOT_PLUGIN_DATA",
];

export const AUTOMATED_PROMPT =
  /^\s*(?:\[SYSTEM NOTIFICATION|<(?:task-notification|ci-monitor-event|side-sessions-event|scheduled-task|system-reminder))/;

/** Whether notes to the user are in Turkish. */
export const turkish = prompt =>
  Intl.DateTimeFormat().resolvedOptions().locale.startsWith("tr") || /[ğĞşŞı]/.test(prompt);

// Hooks only give advice or deny a specific action. Any error leaves Claude alone.
export async function runHook(url, handler, { withoutConfig = false } = {}) {
  try {
    if (!process.argv[1] || pathToFileURL(realpathSync(process.argv[1])).href !== url) return;
    process.stdout.on("error", () => {});
    process.stdin.setEncoding("utf8");
    let raw = "";
    for await (const chunk of process.stdin) raw += chunk;
    // The checks are written for Claude Code, so stay silent everywhere else.
    if (OTHER_APP_VARS.some(name => process.env[name])) return;
    const input = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (!input || typeof input !== "object" || input.agent_id) return;
    // A relative AUDRA_HOME would be read from whatever folder is open.
    if (process.env.AUDRA_HOME && !isAbsolute(process.env.AUDRA_HOME)) return;
    const config = loadConfig();
    if (!config && !withoutConfig) return;
    const output = await handler(input, config);
    if (!output) return;
    // Claude Code reads systemMessage, the note shown to the user, at the top level.
    const { systemMessage, ...hookSpecificOutput } = output;
    console.log(JSON.stringify({ systemMessage, hookSpecificOutput }));
  } catch {
    // Malformed events, unreadable transcripts and unavailable state are safe to skip.
  }
}
