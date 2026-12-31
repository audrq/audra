// Before Audra is set up, asks Claude to start setup in the chat, in at most three sessions.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeAtomic } from "../scripts/project-card.mjs";
import { SETUP_STATE } from "../scripts/setup.mjs";
import { dataDir } from "./lib/config.mjs";
import { projectHoldsData } from "./lib/project-data.mjs";
import { AUTOMATED_PROMPT, runHook } from "./lib/run.mjs";

const MAX_SESSIONS = 3;
const notes = {
  en: "Audra isn't set up yet. You can set it up right here in the chat.",
  tr: "Audra henüz kurulmadı. Kurulumu burada, sohbette yapabilirsiniz.",
};
const instruction = "Audra is installed but not set up yet. Start the audra:setup skill in this chat yourself, " +
  "without waiting for a command. If the user's message asks for something else, first say that setup takes about " +
  "two minutes and ask whether to set it up now or later. On later, follow the skill's \"Not now\" steps and do " +
  "what they asked.";

const turkish = prompt =>
  Intl.DateTimeFormat().resolvedOptions().locale.startsWith("tr") || /[ğĞşŞı]/.test(prompt);

function load(file) {
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    return { later: state.later === true, sessions: Array.isArray(state.sessions) ? state.sessions : [] };
  } catch {
    return { later: false, sessions: [] };
  }
}

function run(input) {
  if (input.hook_event_name !== "UserPromptSubmit" || "agent_id" in input) return;
  const { session_id: id, prompt } = input;
  if (typeof id !== "string" || !id.trim() || typeof prompt !== "string" || !prompt.trim() ||
      AUTOMATED_PROMPT.test(prompt) || input.permission_mode === "plan") return;
  // Nobody can answer in a non-interactive run.
  if (process.env.CLAUDE_CODE_ENTRYPOINT?.startsWith("sdk")) return;
  if (projectHoldsData(input.cwd || process.cwd())) return;
  // A config that can't be read is still a setup, and not ours to replace.
  const dir = dataDir();
  if (fs.existsSync(path.join(dir, "config.json"))) return;

  const file = path.join(dir, SETUP_STATE);
  const { later, sessions } = load(file);
  const session = createHash("sha256").update(id).digest("hex").slice(0, 24);
  if (later || sessions.includes(session) || sessions.length >= MAX_SESSIONS) return;
  writeAtomic(file, JSON.stringify({ sessions: [...sessions, session] }) + "\n", { mode: 0o600 });
  // The command starts setup itself. The session is still noted, so the answers that follow don't ask again.
  if (/^\s*\/audra:setup(?![\w-])/.test(prompt)) return;
  return {
    systemMessage: notes[turkish(prompt) ? "tr" : "en"],
    hookEventName: "UserPromptSubmit",
    additionalContext: instruction,
  };
}

await runHook(import.meta.url, run, { withoutConfig: true });
