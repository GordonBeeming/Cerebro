import { spawnSync } from "node:child_process";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const label = "com.gordonbeeming.cerebro.collector";
const localhost = "http://127.0.0.1:5187";
const script = fileURLToPath(new URL("./service.mjs", import.meta.url));

function xml(value) {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/u.test(value))
    throw Error("Invalid character in launch agent setting");
  return (
    "<string>" +
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;") +
    "</string>"
  );
}

function secretReference(name, value) {
  if (value && !/^op:\/\/ai-secrets\/[^/]+\/[^/]+(?:\/[^/]+)?$/u.test(value))
    throw Error(name + " must be an op://ai-secrets reference");
  return value || undefined;
}

export function agentConfiguration({
  home,
  queue,
  origin = localhost,
  apiKey,
  claudeOAuth,
  node,
  op,
  path,
}) {
  const url = new URL(origin);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    !(url.protocol === "https:" || (loopback && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error(
      "Choose a loopback HTTP or HTTPS Cerebro URL without credentials",
    );
  const key = secretReference("CEREBRO_API_KEY", apiKey);
  const oauth = secretReference("CEREBRO_CLAUDE_OAUTH", claudeOAuth);
  if (!loopback && !key)
    throw Error("A hosted collector needs a 1Password API key reference");
  const environment = {
    HOME: home,
    PATH: path,
    CEREBRO_HOME: queue,
    CEREBRO_URL: url.origin,
    ...(key && { CEREBRO_API_KEY: key }),
    ...(oauth && { CEREBRO_CLAUDE_OAUTH: oauth }),
  };
  let args = [node, script];
  if (key || oauth) {
    if (!op || !isAbsolute(op))
      throw Error("An absolute 1Password CLI path is required");
    // Run the authentication check in the job environment, where the collector will run.
    args = [
      "/bin/zsh",
      "-c",
      'if [ -z "${OP_SERVICE_ACCOUNT_TOKEN:-}" ]; then echo "1Password service-account environment is unavailable to this job" >&2; exit 1; fi; "$1" whoami >/dev/null && exec "$@"',
      "cerebro",
      op,
      "run",
      "--",
      "/usr/bin/env",
      "-u",
      "OP_SERVICE_ACCOUNT_TOKEN",
      ...args,
    ];
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${xml(label)}
  <key>ProgramArguments</key>
  <array>${args.map(xml).join("")}</array>
  <key>EnvironmentVariables</key>
  <dict>${Object.entries(environment)
    .map(([key, value]) => "<key>" + key + "</key>" + xml(value))
    .join("")}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key>${xml(join(queue, "collector.stdout.log"))}
  <key>StandardErrorPath</key>${xml(join(queue, "collector.stderr.log"))}
</dict>
</plist>
`;
}

function command(binary, args) {
  const result = spawnSync(binary, args, { encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

function requireSuccess(result) {
  if (result.status !== 0)
    throw Error(
      result.stderr?.trim() || "Command failed (" + result.status + ")",
    );
  return result.stdout.trim();
}

function readInstalled(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

function writeAgent(file, content) {
  const temp = file + "." + randomUUID();
  writeFileSync(temp, content, { mode: 0o600, flag: "wx" });
  try {
    renameSync(temp, file);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

export function installAgent({ content, file, queue, uid, run = command }) {
  const domain = "gui/" + uid;
  const target = domain + "/" + label;
  const launch = (...args) => run("/bin/launchctl", args);
  const installed = readInstalled(file);
  const status = launch("print", target);
  const loaded = status.status === 0;
  if (loaded && installed === content)
    return "Collector launch agent already installed";
  if (!loaded && !/could not find service/i.test(status.stderr))
    requireSuccess(status);

  if (!loaded) {
    const processes = requireSuccess(
      run("/bin/ps", ["-axww", "-o", "uid=,pid=,command="]),
    );
    const collectors = processes.split("\n").flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/u.exec(line);
      return match &&
        Number(match[1]) === uid &&
        /(?:^|[\s/])collector\/service\.mjs(?:\s|$)/u.test(match[3])
        ? [match[2]]
        : [];
    });
    if (collectors.length)
      throw Error(
        "Stop the existing collector before installing the launch agent. Process IDs " +
          collectors.join(", "),
      );
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  mkdirSync(queue, { recursive: true, mode: 0o700 });
  for (const filename of ["collector.stdout.log", "collector.stderr.log"])
    closeSync(openSync(join(queue, filename), "a", 0o600));
  if (loaded) requireSuccess(launch("bootout", target));
  try {
    if (installed !== content) writeAgent(file, content);
    requireSuccess(launch("bootstrap", domain, file));
  } catch (error) {
    if (installed !== content) {
      if (installed === undefined) {
        if (readInstalled(file) === content) unlinkSync(file);
      } else {
        writeAgent(file, installed);
      }
    }
    if (loaded) {
      try {
        requireSuccess(launch("bootstrap", domain, file));
      } catch (restoreError) {
        throw new AggregateError(
          [error, restoreError],
          "Could not install the collector or restart its previous configuration",
        );
      }
    }
    throw error;
  }
  return "Collector launch agent installed and scheduled";
}

function main(args) {
  const apply = args.length === 1 && args[0] === "--apply";
  if (!apply && args.length)
    throw Error("Usage: node collector/launch-agent.mjs [--apply]");
  const home = homedir();
  const queue = resolve(process.env.CEREBRO_HOME || join(home, ".cerebro"));
  const apiKey = process.env.CEREBRO_API_KEY;
  const claudeOAuth = process.env.CEREBRO_CLAUDE_OAUTH;
  const op =
    apiKey || claudeOAuth
      ? requireSuccess(command("/usr/bin/which", ["op"]))
      : undefined;
  const content = agentConfiguration({
    home,
    queue,
    origin: process.env.CEREBRO_URL || localhost,
    apiKey,
    claudeOAuth,
    node: process.execPath,
    op,
    path: process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin",
  });
  if (!apply) {
    console.log(content);
    return;
  }
  if (process.platform !== "darwin" || !process.getuid())
    throw Error("Install the launch agent as the logged-in macOS user");
  if (Number(process.versions.node.split(".")[0]) < 24)
    throw Error("Node 24 is required");
  console.log(
    installAgent({
      content,
      file: join(home, "Library", "LaunchAgents", label + ".plist"),
      queue,
      uid: process.getuid(),
    }),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    if (error instanceof AggregateError)
      for (const cause of error.errors) console.error(cause.message);
    process.exitCode = 1;
  }
}
