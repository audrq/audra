import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { NEWS } from "../hooks/lib/news.mjs";
import { defaults, fixture, root } from "./helpers.mjs";

const read = file => fs.readFileSync(path.join(root, file), "utf8");
const json = file => JSON.parse(read(file));
// Include new release files before they have been staged.
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  cwd: root, encoding: "utf8",
}).split("\0").filter(Boolean);

test("the package, plugin and marketplace describe the same release", () => {
  const pkg = json("package.json");
  const plugin = json(".claude-plugin/plugin.json");
  const marketplace = json(".claude-plugin/marketplace.json");
  assert.equal(marketplace.plugins.length, 1);
  const [entry] = marketplace.plugins;
  assert.equal(entry.source, "./");
  for (const item of [pkg, marketplace, entry, plugin]) assert.equal(item.name, "audra");
  assert.equal(plugin.displayName, "Audra");
  assert.equal(plugin.license, "MIT");
  assert.equal(plugin.author.name, marketplace.owner.name);
  assert.equal(plugin.description, entry.description);
  assert.equal(pkg.version, plugin.version);
  assert.equal(entry.version, undefined, "keep the plugin version in plugin.json only");
  assert.ok(read("CHANGELOG.md").split(/\r?\n/).includes("## " + plugin.version));

  const shared = Object.fromEntries(["name", "version", "description", "author", "homepage", "repository", "license"]
    .map(key => [key, plugin[key]]));
  assert.deepEqual(json(".antigravity-plugin/plugin.json"), shared);
  assert.deepEqual(json(".codex-plugin/plugin.json"), { ...shared, skills: "./skills/", hooks: {} });
  assert.deepEqual(json(".cursor-plugin/plugin.json"), { ...shared, hooks: {} });
  // Antigravity's converter would pick these up and run a bare node.
  for (const file of ["plugin.json", "hooks.json"]) assert.ok(!fs.existsSync(path.join(root, file)), file);
});

test("the released version has its news in both languages", () => {
  const news = NEWS[json("package.json").version];
  for (const language of ["en", "tr"]) {
    assert.match(news?.[language] ?? "", /^\S[^\r\n]{20,200}\.$/, language);
    assert.doesNotMatch(news[language], /[.!?] /, "one sentence only");
  }
});

test("each event runs exactly the intended Node hook", () => {
  const expected = {
    UserPromptSubmit: ["", "title-reminder", "card-reminder", "setup-start", "brain-grow", "update-note"],
    PreToolUse: ["Agent|Bash|PowerShell", "plan-gate", "card-gate", "quota-gate"],
    PostToolUseFailure: ["", "lessons-reminder"],
    PostToolUse: ["Bash|PowerShell", "lessons-reminder"],
  };
  const { hooks } = json("hooks/hooks.json");
  assert.deepEqual(Object.keys(hooks).sort(), Object.keys(expected).sort());
  for (const [event, [matcher, ...scripts]] of Object.entries(expected)) {
    const paths = scripts.map(script => "hooks/" + script + ".mjs");
    assert.deepEqual(hooks[event], [{ matcher, hooks: paths.map(file => ({
      type: "command", command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/" + file], timeout: 10,
    })) }]);
    for (const file of paths) assert.ok(fs.statSync(path.join(root, file)).isFile());
  }
});

test("manifest commands run from a clean directory with spaces before and after setup", t => {
  const { dir, env } = fixture(t);
  const plugin = path.join(dir, "plugin cache", "audra");
  for (const part of ["hooks", "scripts"]) fs.cpSync(path.join(root, part), path.join(plugin, part), { recursive: true });
  env.AUDRA_HOME = path.join(dir, "custom home");
  const { hooks } = json("hooks/hooks.json");
  function run(event, tool_name, error, hook = 0) {
    const { command, args } = hooks[event][0].hooks[hook];
    const input = JSON.stringify({
      hook_event_name: event, session_id: "clean", cwd: dir, prompt: "x", tool_name, tool_input: { command: "git status" }, error,
    });
    const output = execFileSync(command, args.map(arg => arg.replace("${CLAUDE_PLUGIN_ROOT}", plugin)), {
      cwd: dir, env, input, encoding: "utf8", timeout: 10000,
    });
    return output && JSON.parse(output).hookSpecificOutput;
  }
  assert.equal(run("PreToolUse", "Agent"), "");
  assert.equal(run("PreToolUse", "Agent", undefined, 1), "");
  assert.equal(run("PreToolUse", "Agent", undefined, 2), "");
  assert.equal(run("PostToolUseFailure", "Read", "missing"), "");
  assert.equal(run("PostToolUse", "Bash"), "");
  assert.equal(run("UserPromptSubmit", undefined, undefined, 1), "");
  assert.ok(!fs.existsSync(env.AUDRA_STATE));

  const example = read("skills/setup/SKILL.md").match(/`{3}json\r?\n([^\x60]+)`{3}/)[1];
  assert.deepEqual(JSON.parse(example), defaults);
  fs.mkdirSync(path.join(env.AUDRA_HOME, "lessons"), { recursive: true });
  fs.writeFileSync(path.join(env.AUDRA_HOME, "config.json"), example);
  assert.equal(run("PreToolUse", "Agent").permissionDecision, "deny");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  assert.match(run("PreToolUse", "Agent", undefined, 1).permissionDecisionReason, /audra:introduce/);
  assert.match(run("PreToolUse", "Agent", undefined, 2).permissionDecisionReason, /quota\.mjs"/);
  assert.match(run("UserPromptSubmit", undefined, undefined, 1).additionalContext, /audra:introduce/);
  assert.equal(run("PostToolUseFailure", "Read", "missing"), "");
  assert.match(run("PostToolUseFailure", "Read", "missing").additionalContext, /audra:lessons/);
});

test("skills have matching frontmatter and concise descriptions", () => {
  const skills = files.filter(file => file.endsWith("/SKILL.md"));
  assert.deepEqual(skills.sort(), [
    "skills/brain/SKILL.md", "skills/introduce/SKILL.md", "skills/lessons/SKILL.md", "skills/plan/SKILL.md",
    "skills/setup/SKILL.md",
  ]);
  for (const file of skills) {
    const front = read(file).replace(/\r\n/g, "\n").match(/^---\n([\s\S]+?)\n---\n/)?.[1];
    assert.ok(front, file);
    assert.equal(front.match(/^name: (.+)$/m)?.[1], path.basename(path.dirname(file)));
    const description = front.match(/^description: (.+)$/m)?.[1].trim();
    assert.ok(description && description.length <= 1024, file);
  }
});

test("the brain skill and both READMEs cover every brain command", () => {
  const usage = execFileSync(process.execPath, ["scripts/brain.mjs", "--help"], { cwd: root, encoding: "utf8" });
  const commands = [...usage.matchAll(/^ {2}node brain\.mjs (\w[\w-]*)/gm)].map(match => match[1]);
  assert.ok(commands.length >= 7);
  for (const file of ["skills/brain/SKILL.md", "README.md", "README.tr.md"]) {
    for (const command of commands) assert.ok(read(file).includes("`" + command), file + " misses " + command);
  }
  assert.match(read("skills/brain/SKILL.md"), /--no-open/);
  assert.match(read("skills/setup/SKILL.md"), /"brain": \{ "enabled": true/);
});

test("all relative Markdown links resolve", () => {
  for (const file of files.filter(name => name.endsWith(".md"))) {
    for (const [, href] of read(file).matchAll(/\]\(([^\s)]+)\)/g)) {
      if (/^(?:[a-z]+:|#|\/\/)/i.test(href)) continue;
      const target = path.resolve(root, path.dirname(file), decodeURIComponent(href.split("#")[0]));
      assert.ok(fs.existsSync(target), file + " links to " + href);
    }
  }
});

test("release text contains no private paths, identifiers, account details or dated instructions", () => {
  const patterns = [
    /[a-z]:[\\/]+(?:users|proj[e]ler|documents and settings)[\\/]+/i,
    /\/(?:home|Users)\/[\w.-]+\//,
    /\.[k]aynak\b/i,
    /\b(?:red\s+line|kırmızı\s+çizgi)\b/iu,
    /\b(?:ChatGPT|Gemini|Google AI)\s+(?:Plus|Pro|Ultra)\b/i,
    /\b(?:sub[s]cription|aboneli[kğ]|abone[s]i)/iu,
    /(?:quota|limit|kota)[^\n]{0,30}\d+\s*(?:%|hours?|tokens?|saat)/i,
    /(?:user|kullanıcı)[^\n]{0,50}\b20\d\d-\d\d-\d\d\b/iu,
    /\b20\d\d-\d\d-\d\d\b.{0,40}["“]/,
    /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i,
  ];
  for (const file of files) {
    const content = read(file);
    if (content.includes("\0")) continue;
    for (const pattern of patterns) {
      assert.ok(!pattern.test(content), file + " matched " + pattern);
    }
  }
});
