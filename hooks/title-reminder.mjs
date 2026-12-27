import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { runHook } from "./lib/run.mjs";

const stateDir = process.env.AUDRA_STATE || path.join(os.tmpdir(), "audra");
const hash = value => createHash("sha256").update(value).digest("hex").slice(0, 24);
const automated = /^\s*(?:\[SYSTEM NOTIFICATION|<(?:task-notification|ci-monitor-event|side-sessions-event|scheduled-task|system-reminder))/;
const caveats = " Leave a title the user chose alone. Don't mention this reminder.";
const unnamed = "Claude hasn't chosen a title for this session yet. An auto-generated or scheduled-task title doesn't count. " +
  "If the topic is clear, call set_session_title with session_id \"self\" and a short descriptive title in the user's language." + caveats;
const review = "Does the session title still fit? Only if it's clearly wrong, update it with set_session_title " +
  "using session_id \"self\"." + caveats;

async function scanTranscript(file) {
  const calls = new Set();
  let mentioned = false;
  const input = fs.createReadStream(file, { encoding: "utf8" });
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const mention = line.includes("set_session_title");
    if (!mention && !/"is_error"\s*:\s*true/.test(line)) continue;
    let row;
    try { row = JSON.parse(line.replace(/^\uFEFF/, "")); } catch { continue; }
    // A tool listing is enough to enable reminders, but only a main-session call sets a title.
    if (mention) mentioned = true;
    if (row?.isSidechain || !Array.isArray(row?.message?.content)) continue;
    for (const block of row.message.content) {
      if (row.type === "assistant" && block?.type === "tool_use" &&
          typeof block.name === "string" && block.name.endsWith("set_session_title") &&
          block.input?.session_id === "self") {
        const id = block.id || row.uuid;
        calls.add(typeof id === "string" && id ? id : hash(line));
      } else if (row.type === "user" && block?.type === "tool_result" && block.is_error) {
        calls.delete(block.tool_use_id);
      }
    }
  }
  return { mentioned, title: calls.size ? hash([...calls].at(-1)) : undefined };
}

function cleanup() {
  const cutoff = Date.now() - 14 * 86_400_000;
  for (const entry of fs.readdirSync(stateDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[a-f0-9]{24}\.title(?:\.\d+\.tmp)?$/.test(entry.name)) continue;
    const file = path.join(stateDir, entry.name);
    try { if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file); } catch {}
  }
}

function load(file) {
  try {
    const { count, title, checked } = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Number.isSafeInteger(count) || count < 1) return { count: 0 };
    if (title === undefined) return { count };
    if (typeof title === "string" && /^[a-f0-9]{24}$/.test(title) &&
        Number.isSafeInteger(checked) && checked > 0 && checked <= count) return { count, title, checked };
  } catch {}
  return { count: 0 };
}

async function run(input, config) {
  if (!config.titleReminder || input.hook_event_name !== "UserPromptSubmit" || "agent_id" in input) return;
  const { session_id: id, prompt, transcript_path: transcript } = input;
  if (typeof id !== "string" || !id.trim() || typeof prompt !== "string" || !prompt.trim() || automated.test(prompt)) return;

  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  cleanup();
  // Lessons uses <session>.json, including for session IDs that look like hashes.
  const file = path.join(stateDir, hash(id) + ".title");
  const state = load(file);
  const n = ++state.count;
  const due = state.title ? n - state.checked >= 25 : n === 2 || n === 5 || (n >= 10 && (n - 10) % 15 === 0);
  let additionalContext;
  if (due && typeof transcript === "string" && transcript) {
    try {
      const { mentioned, title } = await scanTranscript(transcript);
      if (mentioned) {
        if (title && title !== state.title) state.title = title;
        else additionalContext = state.title ? review : unnamed;
        if (state.title) state.checked = n;
      }
    } catch {
      // Count the prompt even if the transcript is unavailable.
    }
  }

  const temp = file + "." + process.pid + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    try { fs.unlinkSync(temp); } catch {}
  }
  if (additionalContext) return { hookEventName: "UserPromptSubmit", additionalContext };
}

await runHook(import.meta.url, run);
