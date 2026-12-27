import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// The optional claude-statusline render cache stores an epoch and a Bash
// length-prefixed key before the rendered output. Ignore unknown formats.
function readFields(line) {
  const chars = Array.from(
    line.replace(/\\([n\\])/g, (_, c) => (c === "n" ? "\n" : "\\")),
  );
  const fields = [];
  let offset = 0;
  for (let index = 0; index < 17; index++) {
    const colon = chars.indexOf(":", offset);
    if (colon < offset || colon - offset > 5) return;
    const size = chars.slice(offset, colon).join("");
    if (!/^\d+$/.test(size)) return;
    const end = colon + 1 + Number(size);
    if (chars[end] !== ";") return;
    fields.push(chars.slice(colon + 1, end).join(""));
    offset = end + 1;
  }
  if (offset === chars.length) return fields;
}

export function claudeContextWindow(
  session,
  model,
  home = homedir(),
  runStarted = 0,
) {
  if (
    typeof session !== "string" ||
    !/^[A-Za-z0-9_-]{1,120}$/.test(session) ||
    !model
  )
    return;
  let fd;
  try {
    const cache = join(
      realpathSync(home),
      ".claude",
      "scripts",
      ".render-cache",
    );
    if (realpathSync(cache) !== cache) return;
    fd = openSync(
      join(cache, session),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    if (!fstatSync(fd).isFile()) return;
    const buf = Buffer.alloc(16384);
    const bytes = readSync(fd, buf, 0, buf.length, 0);
    const [epoch, key, output] = buf.toString("utf8", 0, bytes).split("\n", 3);
    if (
      !/^\d+$/.test(epoch) ||
      !key ||
      output === undefined ||
      Number(epoch) < runStarted ||
      Number(epoch) > Date.now() / 1000
    )
      return;
    const fields = readFields(key);
    // Only the exact model in this session can supply its context limit.
    if (!fields || fields[2] !== model || !/^[1-9]\d*$/.test(fields[6])) return;
    const tokens = Number(fields[6]);
    if (Number.isSafeInteger(tokens)) return tokens;
  } catch {
    // Many Claude installations have no status line or per-session cache.
    return;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
