// A Git project without a project card gets a note for the user and an instruction for Claude to create it.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cardPath, findProject } from "../scripts/project-card.mjs";
import { AUTOMATED_PROMPT, runHook } from "./lib/run.mjs";

const stateDir = process.env.AUDRA_STATE || path.join(os.tmpdir(), "audra");
const hash = value => createHash("sha256").update(value).digest("hex").slice(0, 24);
const notes = {
  en: "This project has no project card yet. A card helps other models understand the project. " +
    "Use /audra:introduce to create one.",
  tr: "Bu projenin henüz proje kartı yok. Kart, diğer modellerin projeyi anlamasına yardımcı olur. " +
    "Oluşturmak için /audra:introduce komutunu kullanın.",
};
const instruction = "This Git project has no project card. Before other work in this project, create it with the " +
  "audra:introduce skill, without asking first; it only reads the project. Skip this if the user has said not to.";

const turkish = prompt =>
  Intl.DateTimeFormat().resolvedOptions().locale.startsWith("tr") || /[ğĞşŞı]/.test(prompt);

function cleanup() {
  const cutoff = Date.now() - 14 * 86_400_000;
  for (const entry of fs.readdirSync(stateDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[a-f0-9]{24}\.card(?:\.\d+\.tmp)?$/.test(entry.name)) continue;
    const file = path.join(stateDir, entry.name);
    try { if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file); } catch {}
  }
}

function load(file) {
  try {
    const { count } = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Number.isSafeInteger(count) && count > 0) return count;
  } catch {}
  return 0;
}

function run(input, config) {
  if (!config.projectCards || input.hook_event_name !== "UserPromptSubmit" || "agent_id" in input) return;
  const { session_id: id, prompt, cwd } = input;
  if (typeof id !== "string" || !id.trim() || typeof prompt !== "string" || !prompt.trim() ||
      AUTOMATED_PROMPT.test(prompt) || typeof cwd !== "string" || !cwd) return;
  // Plan mode can't save a card, and these commands already take care of it.
  if (input.permission_mode === "plan" || /^\s*\/audra:(?:introduce|setup)(?![\w-])/.test(prompt)) return;
  const project = findProject(cwd);
  if (!project || fs.existsSync(cardPath(project))) return;

  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  cleanup();
  // Counted per session and project, so moving to another project shows the note again.
  const file = path.join(stateDir, hash(id + "\0" + project.id) + ".card");
  const count = load(file) + 1;
  const temp = file + "." + process.pid + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify({ count }), { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    try { fs.unlinkSync(temp); } catch {}
  }
  if (count !== 1 && count % 10 !== 0) return;
  return {
    systemMessage: notes[turkish(prompt) ? "tr" : "en"],
    hookEventName: "UserPromptSubmit",
    additionalContext: instruction,
  };
}

await runHook(import.meta.url, run);
