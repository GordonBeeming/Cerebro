import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { claudeContextWindow } from "../collector/claude-context.mjs";

test("Claude context limit is optional, model-specific and isolated to the current run", (t) => {
  const home = mkdtempSync(join(tmpdir(), "cb-context-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cache = join(home, ".claude/scripts/.render-cache");
  const model = "claude-test";
  const read = (id = "session", at = 50) =>
    claudeContextWindow(id, model, home, at);
  assert.equal(read(), undefined);
  mkdirSync(cache, { recursive: true });
  const record = (size = "250123") => {
    const fields = [
      "a;b:\n🧠\\n",
      "Claude",
      model,
      "0.25",
      "",
      "33",
      size,
      "100",
      "50",
      "70",
      "0",
      "high",
      "true",
      "AUD",
      "",
      "",
      "day",
    ];
    const key = fields
      .map((s) => Array.from(s).length + ":" + s + ";")
      .join("")
      .replaceAll("\\", "\\\\")
      .replaceAll("\n", "\\n");
    return "100\n" + key + "\ndisplay";
  };
  const file = join(cache, "session");
  writeFileSync(file, record());
  assert.equal(read(), 250123);
  assert.equal(read("session", 101), undefined);
  assert.equal(claudeContextWindow("session", "other", home), undefined);
  assert.equal(read("../.render-cache/session"), undefined);
  symlinkSync(file, join(cache, "linked"));
  assert.equal(read("linked"), undefined);
  for (const value of [
    record("0"),
    record("1e6"),
    record().replace("250123", "99"),
    "100\n1:x;\noutput",
  ]) {
    writeFileSync(file, value);
    assert.equal(read(), undefined);
  }
});
