import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.mjs";

// Hooks only give advice or deny a specific action. Any error leaves Claude alone.
export async function runHook(url, handler) {
  try {
    if (!process.argv[1] || pathToFileURL(realpathSync(process.argv[1])).href !== url) return;
    process.stdout.on("error", () => {});
    process.stdin.setEncoding("utf8");
    let raw = "";
    for await (const chunk of process.stdin) raw += chunk;
    // Codex loads these hooks too and sets PLUGIN_ROOT. Its transcripts differ, so stay silent there.
    if (process.env.PLUGIN_ROOT) return;
    const input = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (!input || typeof input !== "object" || input.agent_id) return;
    const config = loadConfig();
    if (!config) return;
    const output = await handler(input, config);
    if (output) console.log(JSON.stringify({ hookSpecificOutput: output }));
  } catch {
    // Malformed events, unreadable transcripts and unavailable state are safe to skip.
  }
}
