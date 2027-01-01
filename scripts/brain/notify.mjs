// Lets the brain know that a project card has changed, so an open page shows the new notes right away.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brainSettings, dataDir, loadConfig } from "../../hooks/lib/config.mjs";
import { projectHoldsData } from "../../hooks/lib/project-data.mjs";
import { SAFE_DIR } from "../programs.mjs";

const SCRIPT = fileURLToPath(new URL("../brain.mjs", import.meta.url));

/** Starts the work in its own process and never fails, because the card matters more. Does nothing while the brain is off. */
export function tellBrain(cwd) {
  try {
    const { enabled, grow } = brainSettings(loadConfig());
    if (!enabled || projectHoldsData(cwd)) return;
    // Without grow no project joins unasked, but the index holds every card.
    const args = grow ? ["join", "--cwd", resolve(cwd)] : ["build"];
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      cwd: SAFE_DIR, env: { ...process.env, AUDRA_HOME: resolve(dataDir()) }, detached: true, stdio: "ignore", windowsHide: true,
    });
    child.once("error", () => {});
    child.unref();
  } catch {
    // The next search brings the index up to date.
  }
}
