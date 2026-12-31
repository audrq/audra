import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { HEADINGS, HOW_HEADINGS, NOTES_HEADING, WORKING_RULES, parseCard, writeAtomic } from "../scripts/project-card.mjs";
import { fixture, root } from "./helpers.mjs";
import { draft, projects } from "./project-helpers.mjs";

test("a card goes from missing to current to stale", t => {
  const { repo, run, introduce, git, commit, home } = projects(t);
  const dir = repo("demo");
  let result = run("status", "--cwd", dir);
  assert.equal(result.status, 5);
  assert.match(result.stdout, /^missing: no card for demo/);

  const file = introduce(dir);
  assert.equal(path.dirname(file), path.join(home, "projects"));
  assert.match(path.basename(file), /^demo-[a-f0-9]{8}\.md$/);
  const card = fs.readFileSync(file, "utf8");
  assert.match(card, /^---\nproject: demo\n/);
  assert.match(card, /\ncommit: [a-f0-9]{40}\n/);
  assert.match(card, /\nmodel: sonnet\n/);
  assert.ok(card.includes(NOTES_HEADING));
  result = run("status", "--cwd", dir);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "current\n" + file + "\n");
  assert.equal(git(dir, "status", "--porcelain"), "");

  commit(dir, "AGENTS.md", "New rule\n");
  result = run("status", "--cwd", dir);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^stale: CLAUDE\.md, AGENTS\.md or GEMINI\.md changed/);
});

test("many commits make a card stale", t => {
  const { repo, run, introduce, git } = projects(t);
  const dir = repo("busy");
  introduce(dir);
  for (let i = 0; i < 101; i++) git(dir, "commit", "-q", "--allow-empty", "-m", "step");
  assert.match(run("status", "--cwd", dir).stdout, /^stale: 101 commits since the card/);
});

test("folders outside Git and repositories without commits are handled", t => {
  const { repo, run, introduce, plain } = projects(t);
  const outside = plain("notes");
  assert.equal(run("status", "--cwd", outside).status, 5);
  assert.equal(run("begin", "--cwd", outside).status, 2);
  const empty = repo("empty", { commit: false });
  introduce(empty);
  assert.match(run("status", "--cwd", empty).stdout, /^current/);
});

test("a git program inside the project is never run", { skip: process.platform !== "win32" && "only Windows looks there" }, t => {
  const { dir, env, repo, introduce } = projects(t);
  // Claude Code sets this variable, which turns the search off and would hide the problem.
  for (const key of Object.keys(env)) if (/^NoDefaultCurrentDirectoryInExePath$/i.test(key)) delete env[key];
  const project = repo("app");
  introduce(project);
  // Any program that isn't git shows whether the planted one runs.
  const other = path.join(process.env.SystemRoot, "System32", "where.exe");
  for (const folder of [project, dir]) fs.copyFileSync(other, path.join(folder, "git.exe"));
  for (const cwd of [project, dir]) {
    const args = [path.join(root, "scripts", "project-card.mjs"), "status", "--cwd", project];
    const result = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
    assert.match(result.stdout, /^current/, result.stderr);
  }
});

test("a change between begin and save blocks the card and reverts nothing", t => {
  const { repo, run, begin, git } = projects(t);
  const dir = repo("moving");
  const { snapshot, file } = begin(dir);
  fs.writeFileSync(path.join(dir, "readme.txt"), "edited\n");
  fs.writeFileSync(path.join(dir, "new.txt"), "new\n");
  const result = run("save", "--cwd", dir, "--draft", file, "--snapshot", snapshot);
  assert.equal(result.status, 6);
  assert.match(result.stderr, /nothing was reverted:\n {2}new\.txt\n {2}readme\.txt/);
  assert.equal(fs.readFileSync(path.join(dir, "readme.txt"), "utf8"), "edited\n");
  assert.ok(fs.existsSync(path.join(dir, "new.txt")));
  assert.equal(run("status", "--cwd", dir).status, 5);
  assert.equal(git(dir, "stash", "list"), "");
});

test("a dirty tree can be introduced, but further edits to it are noticed", t => {
  const { repo, run, begin, introduce } = projects(t);
  const dirty = name => {
    const dir = repo(name);
    fs.writeFileSync(path.join(dir, "readme.txt"), "changed\n");
    fs.writeFileSync(path.join(dir, "loose.txt"), "one\n");
    return dir;
  };
  introduce(dirty("dirty"));
  const dir = dirty("dirtier");
  const { snapshot, file } = begin(dir);
  fs.writeFileSync(path.join(dir, "loose.txt"), "two\n");
  const result = run("save", "--cwd", dir, "--draft", file, "--snapshot", snapshot);
  assert.equal(result.status, 6);
  assert.match(result.stderr, /loose\.txt/);
  assert.doesNotMatch(result.stderr, /readme\.txt/);
});

test("replacing a card needs --refresh and keeps the notes exactly", t => {
  const { repo, run, begin, introduce } = projects(t);
  const dir = repo("kept");
  const file = introduce(dir);
  assert.equal(run("note", "--cwd", dir, "--text", "- keep tabs").status, 0);
  assert.match(run("note", "--cwd", dir, "--text", "- keep tabs").stdout, /already has/);
  fs.appendFileSync(file, "Written by hand.\n\n## My own heading\n\nMore.\n");
  const notes = text => text.slice(text.indexOf(NOTES_HEADING));
  const before = notes(fs.readFileSync(file, "utf8"));

  const next = begin(dir, draft("Second purpose") + "\n" + NOTES_HEADING + "\n\n- invented\n");
  const args = ["save", "--cwd", dir, "--draft", next.file, "--snapshot", next.snapshot];
  let result = run(...args);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--refresh/);
  result = run(...args, "--refresh", "--model", "haiku");
  assert.equal(result.status, 0, result.stderr);
  const card = fs.readFileSync(file, "utf8");
  assert.match(card, /Second purpose/);
  assert.doesNotMatch(card, /invented/);
  assert.equal(notes(card), before);
});

test("the section on how it works is recommended but not required", t => {
  const { repo, run, begin } = projects(t);
  const save = (name, text) => {
    const dir = repo(name);
    const { snapshot, file } = begin(dir, text);
    const result = run("save", "--cwd", dir, "--draft", file, "--snapshot", snapshot);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(run("status", "--cwd", dir).status, 0);
    return result;
  };
  assert.match(save("without", draft()).stderr, /without the recommended "How it works" section/);
  for (const [name, heading] of [["english", "How it works"], ["turkish", "Nasıl çalışır"]]) {
    const part = `## ${heading}\n\n- A part: does it → \x60docs/part.md\x60\n\n`;
    const { stdout, stderr } = save(name, draft().replace("## Technology", part + "## Technology"));
    assert.equal(stderr, "");
    assert.ok(fs.readFileSync(stdout.trim(), "utf8").includes(part));
  }
});

test("missing headings and secrets are rejected", t => {
  const { repo, run, begin, introduce } = projects(t);
  const dir = repo("careful");
  const attempt = text => {
    const { snapshot, file } = begin(dir, text);
    return run("save", "--cwd", dir, "--draft", file, "--snapshot", snapshot);
  };
  assert.match(attempt(draft().replace("## Folders", "## Other")).stderr, /Missing headings: Folders/);
  const secrets = ["sk-" + "a1".repeat(12), "ghp_" + "b2".repeat(12), "password = '" + "c3".repeat(6) + "'"];
  for (const secret of secrets) {
    const result = attempt(draft(secret));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /secret/);
    assert.ok(!result.stderr.includes(secret));
  }
  assert.equal(run("status", "--cwd", dir).status, 5);
  const file = introduce(dir);
  const before = fs.readFileSync(file, "utf8");
  assert.equal(run("note", "--cwd", dir, "--text", secrets[0]).status, 1);
  assert.equal(run("note", "--cwd", dir, "--text", "two\nlines").status, 2);
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("worktrees share a card and same-named repositories don't", t => {
  const { repo, run, introduce, git, dir } = projects(t);
  const main = repo("app");
  const file = introduce(main);
  const tree = path.join(dir, "app-tree");
  git(main, "worktree", "add", "-q", tree, "-b", "side");
  assert.equal(run("status", "--cwd", tree).stdout, "current\n" + file + "\n");

  const other = repo(path.join("elsewhere", "app"));
  assert.equal(run("status", "--cwd", other).status, 5);
  assert.notEqual(introduce(other), file);

  const address = owner => "https://example.com/" + owner + "/app.git";
  const mine = repo("first"), theirs = repo("second");
  // A real clone, so both copies have the same commits.
  const again = path.join(dir, "third");
  git(dir, "clone", "-q", mine, again);
  git(mine, "remote", "add", "origin", address("alice"));
  git(theirs, "remote", "add", "origin", address("bob"));
  git(again, "remote", "set-url", "origin", "git" + "@example.com:alice/app");
  const shared = introduce(mine);
  assert.match(path.basename(shared), /^app-/);
  assert.equal(run("status", "--cwd", theirs).status, 5);
  assert.match(run("status", "--cwd", again).stdout, /^current/);
});

test("credentials in the origin address stay out of the card", t => {
  const { repo, introduce, git } = projects(t);
  const dir = repo("private");
  git(dir, "remote", "add", "origin", "https://someone:hunter2" + "@example.com/a/b.git?key=hunter2");
  assert.doesNotMatch(fs.readFileSync(introduce(dir), "utf8"), /hunter2|someone/);
});

test("briefs work with spaces and Turkish characters and stay outside the project", t => {
  const { repo, run, introduce, dir } = projects(t);
  const project = repo("Çalışma alanı İçin proje");
  assert.equal(run("brief", "--cwd", project, "--brief", path.join(project, "readme.txt"),
    "--out", path.join(dir, "out.md")).status, 5);
  const card = introduce(project);
  assert.match(path.basename(card), /^calisma-alani-icin-proje-[a-f0-9]{8}\.md$/);
  const task = path.join(dir, "görev dosyası.md");
  fs.writeFileSync(task, "Fix the bug.\n");
  const out = path.join(dir, "kartlı görev.md");
  const result = run("brief", "--cwd", project, "--brief", task, "--out", out);
  assert.equal(result.status, 0, result.stderr);
  const brief = fs.readFileSync(out, "utf8");
  assert.match(brief, /^## Project card\n\n## Purpose\n/);
  assert.match(brief, /## Working rules\n\n- Follow[\s\S]+## Task\n\nFix the bug\.\n$/);
  const inside = path.join(project, "brief.md");
  assert.equal(run("brief", "--cwd", project, "--brief", task, "--out", inside).status, 2);
  assert.ok(!fs.existsSync(inside));
});

test("only a fence around the whole card is removed", t => {
  const { repo, begin, run } = projects(t);
  const block = "```\ndist/\n```";
  const text = draft().replace(/## Do not touch[\s\S]*/, "## Do not touch\n\n" + block + "\n");
  const cases = [text, "```markdown\n" + text + "```\n", "Here it is:\n\n```\n" + text + "```\n",
    "```sh\nls\n```\n\n" + text];
  cases.forEach((input, i) => {
    const dir = repo("fence" + i);
    const { snapshot, file } = begin(dir, input);
    const result = run("save", "--cwd", dir, "--draft", file, "--snapshot", snapshot);
    assert.equal(result.status, 0, result.stderr);
    const card = fs.readFileSync(result.stdout.trim(), "utf8");
    assert.ok(card.includes(block + "\n\n" + NOTES_HEADING), "case " + i + "\n" + card);
  });
});

test("an inner folder with a broken .git is compared by its files", t => {
  const { repo, begin, run, plain } = projects(t);
  const dir = repo("fixtures");
  const sub = plain(path.join("fixtures", "sub"));
  fs.writeFileSync(path.join(sub, ".git"), "not a repo\n");
  fs.writeFileSync(path.join(sub, "a.txt"), "one\n");
  // Git lists this one as a folder, then can't read it.
  const damaged = plain(path.join("fixtures", "damaged", ".git"));
  for (const name of ["objects", "refs"]) fs.mkdirSync(path.join(damaged, name));
  fs.writeFileSync(path.join(damaged, "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(damaged, "config"), "[broken\n");
  const { snapshot, file } = begin(dir);
  const args = ["save", "--cwd", dir, "--draft", file, "--snapshot", snapshot];
  fs.writeFileSync(path.join(sub, "a.txt"), "two\n");
  assert.equal(run(...args).status, 6);
  fs.writeFileSync(path.join(sub, "a.txt"), "one\n");
  const result = run(...args);
  assert.equal(result.status, 0, result.stderr);
});

test("--out needs an existing folder and follows broken links", t => {
  const { repo, introduce, run, dir } = projects(t);
  const project = repo("linked");
  introduce(project);
  const task = path.join(dir, "task.md");
  fs.writeFileSync(task, "Fix it.\n");
  const brief = out => run("brief", "--cwd", project, "--brief", task, "--out", out);
  let result = brief(path.join(dir, "no such folder", "out.md"));
  assert.equal(result.status, 2);
  assert.match(result.stderr, /folder for --out doesn't exist/);

  const link = path.join(dir, "link");
  fs.symlinkSync(path.join(project, "later"), link, "junction");
  result = brief(path.join(link, "out.md"));
  assert.equal(result.status, 2);
  assert.match(result.stderr, /inside the project/);
});

test("a broken file link into the project is refused", t => {
  const { repo, introduce, run, dir } = projects(t);
  const project = repo("leaky");
  introduce(project);
  const task = path.join(dir, "task.md");
  fs.writeFileSync(task, "Fix it.\n");
  const link = path.join(dir, "out.md");
  try {
    fs.symlinkSync(path.join(project, "leak.md"), link, "file");
  } catch (error) {
    if (error.code === "EPERM") return t.skip("file links need extra rights here");
    throw error;
  }
  assert.equal(run("brief", "--cwd", project, "--brief", task, "--out", link).status, 2);
  assert.ok(!fs.existsSync(path.join(project, "leak.md")));
});

test("bad arguments exit with 2", t => {
  const { run, repo } = projects(t);
  const dir = repo("args");
  for (const args of [[], ["other"], ["status"], ["status", "--cwd"], ["status", "--cwd", dir, "--x"],
    ["save", "--cwd", dir], ["status", "--cwd", path.join(dir, "none")]]) {
    assert.equal(run(...args).status, 2, args.join(" "));
  }
});

test("a card is parsed into its header and body", () => {
  const card = "---\nproject: demo\nsource: https://example.com/a\ncommit:\n---\n\n## Purpose\n\nA: b\n---\n";
  const expected = {
    head: { project: "demo", source: "https://example.com/a", commit: "" }, body: "## Purpose\n\nA: b\n---",
  };
  assert.deepEqual(parseCard(card), expected);
  assert.deepEqual(parseCard("\uFEFF" + card), expected);
  assert.deepEqual(parseCard(card.replace(/\n/g, "\r\n")), { ...expected, body: expected.body.replace(/\n/g, "\r\n") });
  for (const text of ["", "## Purpose\n", "---\nproject: demo\n", "\n" + card]) assert.equal(parseCard(text), null);
});

test("an atomic write replaces the file, creates folders and leaves nothing else", t => {
  const { dir } = fixture(t);
  const file = path.join(dir, "new folder", "a.json");
  writeAtomic(file, "one");
  writeAtomic(file, "iki ş", { mode: 0o600 });
  assert.equal(fs.readFileSync(file, "utf8"), "iki ş");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["a.json"]);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("an atomic write retries while the file is in use and then gives up cleanly", t => {
  const { dir } = fixture(t);
  const file = path.join(dir, "a.json");
  writeAtomic(file, "old");
  const failing = (code, times) => {
    const rename = (from, to) => {
      rename.calls += 1;
      if (rename.calls <= times) throw Object.assign(new Error(code), { code });
      fs.renameSync(from, to);
    };
    rename.calls = 0;
    return rename;
  };
  for (const code of ["EPERM", "EACCES", "EBUSY"]) {
    const rename = failing(code, 2);
    writeAtomic(file, code, { rename });
    assert.equal(rename.calls, 3);
    assert.equal(fs.readFileSync(file, "utf8"), code);
  }
  assert.throws(() => writeAtomic(file, "never", { rename: failing("EBUSY", Infinity) }), { code: "EBUSY" });
  const other = failing("ENOSPC", Infinity);
  assert.throws(() => writeAtomic(file, "never", { rename: other }), { code: "ENOSPC" });
  assert.equal(other.calls, 1);
  assert.equal(fs.readFileSync(file, "utf8"), "EBUSY");
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith("a.json")), ["a.json"]);
});

test("the skills match the script's headings and worker rules", () => {
  const read = name => fs.readFileSync(path.join(root, "skills", name, "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const brief = read("introduce").match(/`{3}text\n([\s\S]+?)`{3}/)[1];
  const [first, ...others] = HEADINGS;
  assert.deepEqual(brief.match(/^## .+$/gm), [first, HOW_HEADINGS[0], ...others].map(heading => "## " + heading));
  const plan = read("plan");
  for (const rule of WORKING_RULES.slice(-4)) assert.ok(plan.includes("- " + rule), rule);
  // The card gate only lets read-only agents and some Codex runs through.
  assert.doesNotMatch(plan, /read-only reviews don't need a card/);
  assert.match(plan, /`claude -p` calls need the card even for a read-only review/);
});
