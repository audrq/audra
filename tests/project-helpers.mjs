import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { HEADINGS } from "../scripts/project-card.mjs";
import { fixture, root } from "./helpers.mjs";

export const draft = (purpose = "A demo.") => HEADINGS
  .map(heading => "## " + heading + "\n\n" + (heading === "Purpose" ? purpose : "Not stated."))
  .join("\n\n") + "\n";

// Temporary Git repositories inside a test fixture, without the user's Git settings.
export function projects(t) {
  const f = fixture(t);
  Object.assign(f.env, {
    // Keeps Git from finding this repository around the fixture.
    GIT_CEILING_DIRECTORIES: [path.resolve(root), f.dir].join(path.delimiter),
    GIT_CONFIG_GLOBAL: path.join(f.dir, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    TEMP: path.join(f.dir, "temp"), TMP: path.join(f.dir, "temp"), TMPDIR: path.join(f.dir, "temp"),
  });
  fs.mkdirSync(f.env.TMPDIR);
  fs.writeFileSync(f.env.GIT_CONFIG_GLOBAL,
    "[user]\n\tname = Test\n\temail = test\n[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n");

  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: f.env, encoding: "utf8" }).trim();
  function commit(cwd, name, content) {
    fs.writeFileSync(path.join(cwd, name), content);
    git(cwd, "add", name);
    git(cwd, "commit", "-q", "-m", "Add " + name);
  }
  function plain(name) {
    const dir = path.join(f.dir, name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  function repo(name, options = {}) {
    const dir = plain(name);
    git(dir, "init", "-q");
    if (options.commit !== false) commit(dir, "readme.txt", "demo\n");
    return dir;
  }
  const run = (...args) => spawnSync(process.execPath, [path.join(root, "scripts", "project-card.mjs"), ...args], {
    cwd: f.dir, env: f.env, encoding: "utf8", timeout: 30000,
  });
  function begin(cwd, text = draft()) {
    const result = run("begin", "--cwd", cwd);
    assert.equal(result.status, 0, result.stderr);
    const snapshot = result.stdout.trim();
    const file = path.join(path.dirname(snapshot), "draft.md");
    fs.writeFileSync(file, text);
    return { snapshot, file };
  }
  function introduce(cwd) {
    const { snapshot, file } = begin(cwd);
    const result = run("save", "--cwd", cwd, "--draft", file, "--snapshot", snapshot, "--model", "sonnet");
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  return { ...f, git, commit, plain, repo, run, begin, introduce };
}
