// Starts other programs without running one that a project or notes folder brought along.
// Windows looks for a program without a path in the working folder before it looks in PATH.
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";

/** A working folder that no project, download or note can put a program in. */
export const SAFE_DIR = dirname(process.execPath);

/** An environment variable by name. Windows ignores the case, but a copy of process.env doesn't. */
export function envValue(env, target) {
  const upper = target.toUpperCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === upper && value) return value;
  }
  return "";
}

/** The full path of a program that comes with Windows. */
export const windowsProgram = (name, env = process.env) =>
  join(envValue(env, "SystemRoot") || "C:\\Windows", "System32", name);

/** Runs git on a folder and returns the result of spawnSync. */
export function runGit(folder, args) {
  // Without optional locks, status leaves the index alone.
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  // The full path also keeps a folder that starts with a dash from being read as an option.
  return spawnSync("git", ["-C", resolve(folder), ...args], {
    cwd: SAFE_DIR, env, encoding: "utf8", windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
  });
}
