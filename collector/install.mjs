import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  copyFileSync,
  constants,
  statSync,
  chmodSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
const home = homedir();
const script = fileURLToPath(new URL("./register.mjs", import.meta.url));
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const remove = process.argv.includes("--remove");
const apply = process.argv.includes("--apply");
const paths = {
  Claude: ".claude/settings.json",
  Codex: ".codex/hooks.json",
  Grok: ".grok/hooks/cerebro.json",
  Antigravity: ".gemini/config/hooks.json",
};
const changes = [];
const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
for (const [agent, rel] of Object.entries(paths)) {
  if (agent === "Codex" && process.argv.includes("--managed")) continue;
  const file = resolve(home, rel);
  const exists = existsSync(file);
  if (!exists && remove) continue;
  const original = exists ? readFileSync(file, "utf8") : "{}";
  let config;
  try {
    config = JSON.parse(original);
  } catch (cause) {
    throw Error("Invalid JSON in " + rel, { cause });
  }
  if (!object(config)) throw Error("Invalid settings in " + rel);
  const before = JSON.stringify(config);
  const agy = agent === "Antigravity";
  const section = agy ? "cerebro" : "hooks";
  if (remove && !(section in config)) continue;
  const hooks = (config[section] ??= {});
  if (!object(hooks)) throw Error("Invalid hook section in " + rel);
  const events = agy
    ? ["SessionStart", "PreInvocation", "PostToolUse", "Stop"]
    : [
        "SessionStart",
        "UserPromptSubmit",
        "PermissionRequest",
        "PostToolUse",
        "Stop",
        "SessionEnd",
      ];
  for (const event of events) {
    const entries = event in hooks ? hooks[event] : [];
    if (!Array.isArray(entries) || !entries.every(object))
      throw Error("Invalid " + event + " hook list in " + rel);
    // Match the script and event, leaving the versioned Node path free to change.
    const suffix = " " + [quote(script), agent, event].join(" ");
    const owned = (hook) =>
      typeof hook?.command === "string" &&
      hook.command.endsWith(suffix) &&
      /^'(?:[^']|'\\'')+'$/u.test(hook.command.slice(0, -suffix.length));
    const hook = {
      type: "command",
      command: quote(process.execPath) + suffix,
      timeout: 5,
    };
    const direct = agy && event !== "PostToolUse";
    hooks[event] = entries.flatMap((entry) => {
      if (direct) return owned(entry) ? [] : [entry];
      if (!Array.isArray(entry.hooks))
        throw Error("Invalid " + event + " hook group in " + rel);
      const others = entry.hooks.filter((command) => !owned(command));
      if (others.length === entry.hooks.length) return [entry];
      return others.length ? [{ ...entry, hooks: others }] : [];
    });
    if (!remove)
      hooks[event].push(
        direct ? hook : { ...(agy ? { matcher: ".*" } : {}), hooks: [hook] },
      );
    if (!hooks[event].length) delete hooks[event];
  }
  if (agy && remove && !Object.keys(hooks).length) delete config.cerebro;
  console.log(apply ? "Updating" : "Preview", rel, Object.keys(hooks));
  if (!apply || before === JSON.stringify(config)) continue;
  changes.push({
    file,
    exists,
    config,
    mode: exists ? statSync(file).mode & 0o777 : 0o600,
  });
}
// Parse and validate every settings file before changing the first one.
for (const { file, exists, config, mode } of changes) {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  if (exists)
    copyFileSync(
      file,
      file + ".before-cerebro-" + Date.now(),
      constants.COPYFILE_EXCL,
    );
  const tmp = file + "." + process.pid;
  writeFileSync(tmp, JSON.stringify(config, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  chmodSync(tmp, mode);
  renameSync(tmp, file);
}
