// The first message after an update shows one line about what is new. Uses only files on this computer.
import fs from "node:fs";
import path from "node:path";
import { growRecord, readJoined } from "../scripts/brain/store.mjs";
import { findProject } from "../scripts/project-card.mjs";
import { appVersion, readSeen, recordSeen } from "../scripts/seen-version.mjs";
import { brainSettings, dataDir } from "./lib/config.mjs";
import { NEWS } from "./lib/news.mjs";
import { projectHoldsData } from "./lib/project-data.mjs";
import { AUTOMATED_PROMPT, runHook, turkish } from "./lib/run.mjs";

const STALE_LOCK_MS = 60_000;
const notes = {
  en: version => `Audra was updated to ${version}: `,
  tr: version => `Audra ${version} sürümüne güncellendi: `,
};

function isNewer(version, seen) {
  const [a, b] = [version, seen].map(text => text.split(".").map(Number));
  const i = a.findIndex((part, at) => part !== b[at]);
  return i >= 0 && a[i] > b[i];
}

/** Whether brain-grow has something to say at this very message. One note at a time is enough. */
async function isJoining(config, cwd) {
  const { enabled, grow } = brainSettings(config);
  if (!enabled || !grow || typeof cwd !== "string" || !cwd) return false;
  const project = findProject(cwd);
  if (!project) return false;
  const root = path.join(path.resolve(dataDir()), "brain");
  return fs.existsSync(growRecord(root, project.id)) || !(await readJoined(root))?.some(({ id }) => id === project.id);
}

/** Runs fn in one session at a time. Another one that comes meanwhile does nothing. */
function alone(file, fn) {
  try {
    fs.closeSync(fs.openSync(file, "wx", 0o600));
  } catch (error) {
    // Left over from a crash. The next message finds it gone.
    if (error.code === "EEXIST" && Date.now() - fs.statSync(file).mtimeMs > STALE_LOCK_MS) fs.rmSync(file, { force: true });
    return false;
  }
  try {
    return fn();
  } finally {
    fs.rmSync(file, { force: true });
  }
}

async function run(input, config) {
  if (input.hook_event_name !== "UserPromptSubmit" || "agent_id" in input) return;
  const { prompt, cwd } = input;
  if (typeof prompt !== "string" || !prompt.trim() || AUTOMATED_PROMPT.test(prompt)) return;
  // Nobody reads the note in a non-interactive run.
  if (process.env.CLAUDE_CODE_ENTRYPOINT?.startsWith("sdk")) return;
  if (/^\s*\/audra:setup(?![\w-])/.test(prompt) || projectHoldsData(cwd || process.cwd())) return;

  const dir = dataDir();
  const version = appVersion();
  const news = NEWS[version];
  // Settings without this file come from a version that didn't keep it yet.
  const isDue = () => isNewer(version, readSeen(dir) ?? "0.0.0");
  if (!news || !isDue() || await isJoining(config, cwd)) return;
  const isOurs = alone(path.join(dir, "seen-version.lock"), () => {
    if (!isDue()) return false;
    recordSeen(dir);
    return true;
  });
  if (!isOurs) return;
  const language = turkish(prompt) ? "tr" : "en";
  return { systemMessage: notes[language](version) + news[language], hookEventName: "UserPromptSubmit" };
}

await runHook(import.meta.url, run);
