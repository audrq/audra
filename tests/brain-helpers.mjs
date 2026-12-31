// A brain in a test fixture with Git repositories. Commands run in this process.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { main } from "../scripts/brain.mjs";
import { findProject } from "../scripts/project-card.mjs";
import { projects } from "./project-helpers.mjs";

export async function until(check, what) {
  const end = Date.now() + 20_000;
  while (!check()) {
    assert.ok(Date.now() < end, "waited too long for " + what);
    await sleep(20);
  }
}

export function brain(t, settings = {}) {
  let call = null;
  // Registered before the fixture's own cleanup, because the server's file is needed to stop it.
  t.after(() => call?.("stop"));
  const f = projects(t);
  // main() runs Git from this process, which must not find the repository around the fixture either.
  const ceiling = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = f.env.GIT_CEILING_DIRECTORIES;
  t.after(() => {
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = ceiling;
  });
  const file = (...parts) => path.join(f.home, ...parts);
  const write = (target, text) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  };
  const set = values => f.configure({ brain: { enabled: true, grow: true, ...values } });
  set(settings);
  call = async (...args) => {
    const result = { out: "", err: "" };
    result.code = await main(args, {
      env: f.env, openBrowser: () => assert.fail("no browser may open"),
      out: text => { result.out += text + "\n"; }, err: text => { result.err += text + "\n"; },
    });
    return result;
  };
  const card = (dir, name, more = "") => {
    const { id } = findProject(dir);
    write(file("projects", id + ".md"), `---\nproject: ${name}\n---\n\n## Purpose\n\nAbout ${name}.\n${more}`);
    return id;
  };
  const lesson = (name, project) =>
    write(file("lessons", name + ".md"), (project ? `---\nproject: ${project}\n---\n` : "") + `## ${name}\n\nrule\n`);
  return {
    ...f, file, write, set, call, card, lesson,
    joined: () => JSON.parse(fs.readFileSync(file("brain", "joined.json"), "utf8")).projects,
    async titles(...filter) {
      const { code, out, err } = await call("search", "--query", "rule about", "--limit", "100", "--json", ...filter);
      assert.equal(code, 0, err);
      const { results, warnings } = JSON.parse(out);
      assert.deepEqual(warnings, []);
      return results.map(({ title, project }) => title + (project ? "@" + project.replace(/-[0-9a-f]{8}$/, "") : "")).sort();
    },
  };
}
