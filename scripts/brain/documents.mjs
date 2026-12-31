// Finds the documents a project card points to. A model wrote the card, so its paths are only wishes: each one is
// checked here, and whatever isn't clearly a document of that very project is never opened.
import { lstat, realpath } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { findProject, hasSource, inside, samePath } from "../project-card.mjs";
import { runGit } from "../programs.mjs";

export const MAX_DOCUMENTS = 30;
export const NETWORK = /^[\\/]{2}/;

// Windows ignores case in paths.
export const pathCase = path => (process.platform === "win32" ? path.toLowerCase() : path);

const BULLET_START = /^ {0,3}[-*+][ \t]+/m;
const CODE_SPAN = /`([^`\n]+)`/g;
const DOCUMENT = /\.md$/i;
// Windows opens a device for these names, whatever the ending.
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
const GONE = ["ENOENT", "ENOTDIR", "ENAMETOOLONG", "EINVAL"];

/** The Markdown paths behind the arrows of a "How it works" section. Folders and code files are left out. */
export function namedDocuments(text) {
  const paths = text.split(BULLET_START).slice(1).flatMap(item => {
    const arrow = item.indexOf("→");
    return arrow < 0 ? [] : [...item.slice(arrow).matchAll(CODE_SPAN)].map(([, path]) => path.trim());
  });
  return [...new Set(paths)].filter(path => DOCUMENT.test(path));
}

/**
 * Whether a path is relative, stays below its folder and names nothing hidden. A colon would mean a drive or an NTFS
 * stream, and a backslash is a separator on Windows only.
 */
export function isPlainPath(path) {
  return DOCUMENT.test(path) && !/[\\:\p{Cc}]/u.test(path) && path.split("/").every(part =>
    part !== "" && !part.startsWith(".") && !/[. ]$/.test(part) && part.toLowerCase() !== "node_modules" && !DEVICE.test(part));
}

/** The project and the real path of its repository if it's still the joined one, or null. */
async function openRepository(root, id) {
  try {
    const real = await realpath(root);
    if (NETWORK.test(real)) return null;
    const project = findProject(real);
    // Another project may have taken the place of this one.
    return project?.id === id && await realpath(project.root) === real ? { project, real } : null;
  } catch {
    return null;
  }
}

/**
 * The paths that Git tracks or would add, or null if Git can't tell. Asking for what is allowed, not for what is
 * ignored, also leaves out the files of repositories nested in this one.
 */
function visibleToGit(root, paths) {
  // Without the setting, a repository could name a program for Git to run here.
  const result = runGit(root, ["--literal-pathspecs", "-c", "core.fsmonitor=false",
    "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...paths]);
  return result.error || result.status !== 0 ? null : new Set(result.stdout.split("\0"));
}

/**
 * Checks the paths of one card against the project's repository. Returns { root, files, waiting, skipped, over }:
 * waiting holds the paths that can't be checked now, skipped and over count the refused ones and those above the limit.
 * With a source, the address the card states, nothing is read and foreign is true if the repository has another one.
 */
export async function findDocuments({ id, root, dir, paths, maxBytes, source = null }) {
  const plain = paths.filter(isPlainPath);
  const distinct = [...new Map(plain.map(path => [pathCase(path), path])).values()];
  const wanted = distinct.slice(0, MAX_DOCUMENTS);
  const found = { root: null, files: [], waiting: [], skipped: paths.length - plain.length, over: distinct.length - wanted.length };
  if (!wanted.length) return found;
  // Checked before anything touches the path, because even a look would contact the server.
  const repository = root && !NETWORK.test(root) ? await openRepository(root, id) : null;
  if (!repository) return { ...found, waiting: wanted };
  const { project, real } = repository;
  if (source && !hasSource(project, source)) return { ...found, foreign: true };

  const files = [];
  for (const rel of wanted) {
    const path = join(real, rel);
    try {
      const info = await lstat(path);
      const { size, mtimeMs, ctimeMs } = info;
      const target = await realpath(path);
      // Any link on the way, a short Windows name or another spelling gives a different real path.
      // Another hard link can lie outside the repository, and no path shows that.
      if (info.isFile() && info.nlink <= 1 && size <= maxBytes && samePath(target, path) && !inside(dir, target)) {
        files.push({ rel: relative(real, target).split(sep).join("/"), path: target, size, mtimeMs, ctimeMs });
      } else found.skipped += 1;
    } catch (error) {
      if (GONE.includes(error.code)) found.skipped += 1;
      else found.waiting.push(rel);
    }
  }
  if (!files.length) return found;
  const visible = visibleToGit(real, files.map(({ rel }) => rel));
  if (!visible) return { ...found, waiting: [...found.waiting, ...files.map(({ rel }) => rel)] };
  const allowed = files.filter(({ rel }) => visible.has(rel));
  return { ...found, root: real, files: allowed, skipped: found.skipped + files.length - allowed.length };
}
