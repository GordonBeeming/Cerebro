import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from "node:fs";

const args = process.argv.slice(2);
if (
  process.platform !== "darwin" ||
  !process.getuid() ||
  Number(process.versions.node.split(".")[0]) < 24
)
  throw Error("Run as the signed-in Mac user with Node 24 or later.");
if (args.some((a) => !["--apply", "--remove", "--user-only"].includes(a)))
  throw Error("Use --apply or --apply --remove.");
const source = fileURLToPath(new URL("../collector/", import.meta.url));
const dest = join(homedir(), "Library/Application Support/Cerebro/collector");
const remove = args.includes("--remove");
console.log(
  remove
    ? "Remove Cerebro hook registrations. Keep the collector and local history."
    : "Install Claude, Grok and Antigravity user hooks, managed Codex hooks for this user, and the collector at login. All projects report session metadata and usage to the local collector.",
);
if (!args.includes("--apply")) {
  console.log(
    "Preview only. Use --apply to continue with macOS administrator approval.",
  );
  process.exit(0);
}
const run = (file, ...params) =>
  execFileSync(process.execPath, [join(dest, file), ...params], {
    stdio: "inherit",
  });
mkdirSync(dest, { recursive: true, mode: 0o700 });
for (const file of [
  "install",
  "inspect",
  "project",
  "claude-context",
  "launch-agent",
  "limits",
  "outbox",
  "push",
  "register",
  "service",
]) {
  const path = join(dest, file + ".mjs");
  const temp = path + "." + process.pid;
  writeFileSync(temp, readFileSync(join(source, file + ".mjs")), {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(temp, path);
}
run("install.mjs", "--managed", ...args);
if (!remove) {
  // A routine hook update must not redirect an existing hosted collector to loopback.
  const plist = join(
    homedir(),
    "Library/LaunchAgents/com.gordonbeeming.cerebro.collector.plist",
  );
  if (existsSync(plist) && !process.env.CEREBRO_URL) {
    const current = JSON.parse(
      execFileSync(
        "/usr/bin/plutil",
        ["-extract", "EnvironmentVariables", "json", "-o", "-", plist],
        { encoding: "utf8" },
      ),
    );
    for (const key of [
      "CEREBRO_URL",
      "CEREBRO_HOME",
      "CEREBRO_API_KEY",
      "CEREBRO_CLAUDE_OAUTH",
    ])
      if (current[key]) process.env[key] ??= current[key];
  }
  run("launch-agent.mjs", "--apply");
}
if (args.includes("--user-only")) {
  console.log(
    "User installation complete. Managed Codex registration pending.",
  );
  process.exit(0);
}
const writer = readFileSync(join(source, "system-hooks.py"), "utf8");
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const command = [
  "/usr/bin/python3",
  "-I",
  "-c",
  writer,
  String(process.getuid()),
  process.execPath,
  join(dest, "register.mjs"),
  remove ? "remove" : "install",
]
  .map(quote)
  .join(" ");
execFileSync(
  "/usr/bin/osascript",
  [
    "-e",
    "on run argv",
    "-e",
    "do shell script (item 1 of argv) with administrator privileges with prompt (item 2 of argv)",
    "-e",
    "end run",
    "--",
    command,
    remove
      ? "Remove your Cerebro managed Codex hooks."
      : "Install Cerebro managed Codex hooks for your account across all projects. Report session metadata and token usage to the local collector.",
  ],
  { stdio: "inherit" },
);
console.log("Managed Codex hooks " + (remove ? "removed." : "installed."));
