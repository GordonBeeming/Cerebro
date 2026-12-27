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
  const [root, common, ...extra] = output.replace(/\r?\n$/, "").split(/\r?\n/);
  if (
    extra.length ||
    !root ||
    !common ||
    !isAbsolute(root) ||
    !isAbsolute(common)
  )
    return fallback;
  // Separate git dirs and submodules can put metadata in arbitrary locations.
  return basename(common) === ".git" ? dirname(common) : root;
}
