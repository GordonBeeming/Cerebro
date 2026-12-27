import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { projectRoot } from "../collector/project.mjs";

test("linked worktrees and nested folders share the main checkout project", (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "cerebro project-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const main = join(home, "github", "owner", "project");
  const common = join(main, ".git");
  const task = join(home, "worktrees", "owner", "project", "branch-slug");
  const meta = join(common, "worktrees", "branch-slug");
  for (const folder of [
    join(common, "objects"),
    join(common, "refs"),
    meta,
    join(main, "src"),
    join(task, "src"),
  ])
    mkdirSync(folder, { recursive: true });
  writeFileSync(join(common, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(meta, "HEAD"), "ref: refs/heads/branch-slug\n");
  writeFileSync(join(meta, "commondir"), "../..\n");
  writeFileSync(join(meta, "gitdir"), join(task, ".git") + "\n");
  writeFileSync(join(task, ".git"), "gitdir: " + meta + "\n");
  for (const path of [main, join(main, "src"), task, join(task, "src")])
    assert.equal(projectRoot(path), main);
  assert.equal(projectRoot(home), home);
  const missing = join(home, "worktrees", "owner", "project", "gone");
  assert.equal(projectRoot(missing), missing);
  assert.equal(projectRoot(undefined), undefined);
  assert.equal(projectRoot("relative"), "relative");
});
