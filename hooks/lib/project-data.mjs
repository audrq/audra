// A repository can set AUDRA_HOME in its project settings, so a data directory inside it can't be trusted.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { inside } from "../../scripts/project-card.mjs";

/** The nearest folder that holds .git, or the folder itself. */
function projectRoot(cwd) {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return resolve(cwd);
  }
}

/** Whether AUDRA_HOME lies inside the open project. The default data directory and Claude's own folder never count. */
export function projectHoldsData(cwd, env = process.env) {
  const home = env.AUDRA_HOME;
  if (!home) return false;
  const claude = [env.CLAUDE_CONFIG_DIR, join(homedir(), ".claude")].filter(dir => dir && isAbsolute(dir));
  return !claude.some(dir => inside(dir, home)) && inside(projectRoot(cwd), home);
}
