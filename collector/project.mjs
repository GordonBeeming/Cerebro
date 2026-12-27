import { execFileSync } from "node:child_process";
import { basename, dirname, isAbsolute } from "node:path";

// A linked worktree's top-level folder names the task. Its shared .git
// directory belongs to the main checkout and identifies the project.
export function projectRoot(path, fallback = path) {
  if (typeof path !== "string" || !isAbsolute(path)) return fallback;
  let output;
  try {
    output = execFileSync(
      "git",
      [
        "-C",
        path,
        "rev-parse",
        "--path-format=absolute",
        "--show-toplevel",
        "--git-common-dir",
        "--git-dir",
      ],
      {
        encoding: "utf8",
        timeout: 1000,
        stdio: ["ignore", "pipe", "ignore"],
        // Git hooks may inherit another checkout's GIT_DIR or GIT_WORK_TREE.
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          GIT_TERMINAL_PROMPT: "0",
        },
      },
    );
  } catch (error) {
    // Report the observed directory even if Git is unavailable or the
    // checkout has already been removed by the time the collector runs.
    if (error.code || error.status !== undefined) return fallback;
    throw error;
  }
  const [root, common, gitDir, ...extra] = output
    .replace(/\r?\n$/, "")
    .split(/\r?\n/);
  if (
    extra.length ||
    !root ||
    !common ||
    !gitDir ||
    !isAbsolute(gitDir) ||
    !isAbsolute(root) ||
    !isAbsolute(common)
  )
    return fallback;
  // Separate git dirs and submodules can put metadata in arbitrary locations.
  return gitDir !== common && basename(common) === ".git"
    ? dirname(common)
    : root;
}

// A failed lookup must not replace a confirmed repository or become permanent.
export function resolveRepository(row, now = Date.now(), lookup = projectRoot) {
  const { state, data } = row;
  if (state.projectPath !== data.path) {
    state.projectPath = data.path;
    state.retryProjectAt = 0;
    state.projectDelay = 1000;
  }
  if (now < state.retryProjectAt) return;
  const found = lookup(data.path, null);
  if (found) {
    data.repository = found;
    state.retryProjectAt = Infinity;
  } else {
    data.repository ??= data.path;
    state.retryProjectAt = now + state.projectDelay;
    state.projectDelay = Math.min(state.projectDelay * 2, 60000);
  }
}
