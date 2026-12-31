import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { runGit, windowsProgram } from "../scripts/programs.mjs";
import { root } from "./helpers.mjs";

test("a folder that starts with a dash isn't read as an option", () => {
  for (const folder of ["--version", "-c", "--exec-path"]) {
    const { status, stdout, stderr } = runGit(folder, ["rev-parse", "--show-toplevel"]);
    assert.notEqual(status, 0);
    assert.equal(stdout, "");
    assert.match(stderr, /cannot change to/);
  }
});

test("Windows programs get a full path, whatever the case of the variable", () => {
  for (const env of [{ SystemRoot: "W:/Windows" }, { SYSTEMROOT: "W:/Windows" }]) {
    assert.equal(windowsProgram("reg.exe", env), path.join("W:/Windows", "System32", "reg.exe"));
  }
  assert.match(windowsProgram("reg.exe", {}), /^C:.*System32.reg\.exe$/);
});

test("no script starts git or a Windows program by itself", () => {
  const files = ["hooks", "scripts"].flatMap(dir => fs.readdirSync(path.join(root, dir), { recursive: true })
    .filter(name => name.endsWith(".mjs")).map(name => path.join(dir, name)));
  assert.ok(files.length > 10);
  for (const file of files.filter(name => path.basename(name) !== "programs.mjs")) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    assert.doesNotMatch(text, /\b(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\(\s*["'`]/, file);
  }
});
