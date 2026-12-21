import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  writeFileSync,
  statSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("managed Codex hooks preserve other entries and only run for the installing uid", () => {
  execFileSync("python3", [
    "-B",
    "-c",
    `
import json, os, runpy, subprocess, tempfile
from pathlib import Path
update = runpy.run_path("collector/system-hooks.py")["update"]
with tempfile.TemporaryDirectory() as d:
    base = Path(d)
    path = base/"hooks.json"
    old = {"hooks":{"Stop":[{"hooks":[{"type":"command","command":"another-hook"}]}]}}
    path.write_text(json.dumps(old))
    uid = os.getuid() or 501
    def apply(user, remove=False):
        update(base, user, "/bin/echo", "/Users/a b's/register.mjs", remove)
    apply(uid)
    first = path.read_bytes()
    apply(uid)
    assert path.read_bytes() == first
    apply(uid+1)
    hooks = json.loads(path.read_bytes())["hooks"]
    assert len(hooks) == 6
    for event, entries in hooks.items():
        for i, entry in enumerate(entries[-2:]):
            command = entry["hooks"][0]["command"]
            output = subprocess.check_output(["/bin/sh","-c",command],text=True)
            expected = "/Users/a b's/register.mjs Codex "+event+chr(10) if not i and os.getuid() else ""
            assert output == expected
    apply(uid+1,True)
    assert path.read_bytes() == first
    apply(uid,True)
    assert json.loads(path.read_bytes()) == old
    assert any(p.read_bytes()==json.dumps(old).encode() for p in base.glob("*.before-*"))
`,
  ]);
});

test("managed installation does not add duplicate user Codex hooks", (t) => {
  const home = mkdtempSync(join(tmpdir(), "cerebro-global-"));
  t.after(() => rmSync(home, { recursive: true }));
  for (let n = 0; n < 2; n++)
    execFileSync(
      process.execPath,
      ["collector/install.mjs", "--managed", "--apply"],
      { env: { ...process.env, HOME: home } },
    );
  assert.equal(existsSync(join(home, ".codex/hooks.json")), false);
  for (const file of [
    ".claude/settings.json",
    ".grok/hooks/cerebro.json",
    ".gemini/config/hooks.json",
  ]) {
    const config = JSON.parse(readFileSync(join(home, file), "utf8"));
    assert.equal((config.hooks ?? config.cerebro).SessionStart.length, 1);
  }
});

test("preflight validates every hook file and upgrades keep permissions and one command", (t) => {
  const home = mkdtempSync(join(tmpdir(), "cerebro-preflight-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const apply = (...flags) =>
    execFileSync(
      process.execPath,
      ["collector/install.mjs", "--apply", ...flags],
      { env: { HOME: home }, stdio: "pipe" },
    );
  apply();
  const file = join(home, ".claude/settings.json");
  const other = join(home, ".gemini/config/hooks.json");
  const original = readFileSync(other, "utf8");
  const stale = readFileSync(file, "utf8").replaceAll(
    process.execPath,
    "/old/bin/node",
  );
  writeFileSync(file, stale);
  chmodSync(file, 0o640);
  writeFileSync(other, "{");
  assert.throws(() => apply(), /Invalid JSON in .gemini/);
  assert.equal(readFileSync(file, "utf8"), stale);
  writeFileSync(other, original);
  apply();
  const settings = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(settings.hooks.SessionStart.length, 1);
  assert.ok(
    settings.hooks.SessionStart[0].hooks[0].command.includes(process.execPath),
  );
  assert.equal(statSync(file).mode & 0o777, 0o640);
  writeFileSync(file, stale);
  apply("--remove");
  assert.equal(
    JSON.parse(readFileSync(file, "utf8")).hooks.SessionStart,
    undefined,
  );
});

test("managed hook writer reports malformed inputs before writing", () => {
  assert.throws(
    () =>
      execFileSync("python3", ["collector/system-hooks.py"], { stdio: "pipe" }),
    /Usage: system-hooks/,
  );
  assert.throws(
    () =>
      execFileSync(
        "python3",
        [
          "-c",
          `import runpy
runpy.run_path("collector/system-hooks.py")["merge"]({"hooks":{"Stop":[{}]}},501,"/bin/node","/tmp/test",False)`,
        ],
        { stdio: "pipe" },
      ),
    /Expected a hooks list in Codex Stop group 1/,
  );
});

test("packaged reporter forces cloud source and destination before imports", (t) => {
  const home = mkdtempSync(join(tmpdir(), "cerebro-cloud-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const archive = join(home, "report.zip");
  execFileSync("python3", ["scripts/package-cloud-skill.py", archive]);
  execFileSync("python3", ["-m", "zipfile", "-e", archive, home]);
  const options = {
    cwd: home,
    env: {
      HOME: home,
      CEREBRO_SOURCE: "Local",
      CEREBRO_URL: "http://localhost:5187",
    },
    input: JSON.stringify({
      kind: "session",
      source: "Local",
      agent: "Codex",
      session: "test",
    }),
    stdio: "pipe",
    encoding: "utf8",
  };
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        ["cerebro-report/collector/report.mjs"],
        options,
      ),
    /Missing runtime CEREBRO_API_KEY/,
  );
  options.env.CEREBRO_API_KEY = "test-only";
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
globalThis.fetch=async (url,request)=>{
 console.log(JSON.stringify([url.href, JSON.parse(request.body).source]));
 return Response.json({});
};
await import("./cerebro-report/collector/report.mjs");
`,
    ],
    options,
  );
  assert.deepEqual(JSON.parse(output.split("\n")[0]), [
    "https://cerebro.gordonbeeming.dev/api/v1/events",
    "Cloud",
  ]);
});
