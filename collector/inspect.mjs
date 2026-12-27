import {
  readFileSync,
  realpathSync,
  statSync,
  openSync,
  readSync,
  closeSync,
  readdirSync,
  existsSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";

const validThread = (id) => typeof id === "string" && /^[a-z0-9-]+$/i.test(id);
// Some Codex hooks carry the root session ID but point at a subagent rollout.
// Discover the child separately and never replace the parent's usage source.
const rolloutId = (path) =>
  path?.match(/-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i)?.[1];
const codexFolder = (home) => join(home, ".codex/sessions");

export const tokenCount = (value) =>
  Number.isSafeInteger(value) && value >= 0 ? value : undefined;
export const contextSize = (value) =>
  Number.isSafeInteger(value) && value > 0 ? value : undefined;

export function validStarted(value) {
  return Number.isSafeInteger(value) &&
    value > 0 &&
    value <= Math.floor(Date.now() / 1000)
    ? value
    : undefined;
}

function transcriptStarted(timestamp) {
  if (
    typeof timestamp === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      timestamp,
    )
  )
    return validStarted(Math.floor(Date.parse(timestamp) / 1000));
}

function codexParent(meta, session) {
  if (meta?.id !== session) return;
  const nested = meta.source?.subagent?.thread_spawn?.parent_thread_id;
  const parent = meta.parent_thread_id ?? nested;
  if (
    validThread(parent) &&
    parent !== session &&
    (!nested || nested === parent)
  )
    return parent;
}

export function discoverCodexChildren(
  parents,
  home = homedir(),
  now = Date.now(),
  known = new Set(),
) {
  const base = codexFolder(home);
  if (!parents.size || !existsSync(base)) return [];
  const realBase = realpathSync(base);
  const children = [];
  for (const name of readdirSync(base, { recursive: true })) {
    const match = name.match(
      /-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i,
    );
    if (!match || parents.has(match[1]) || known.has(match[1])) continue;
    try {
      const file = realpathSync(join(base, name));
      if (!file.startsWith(realBase + sep)) continue;
      const stat = statSync(file);
      if (!stat.isFile() || stat.mtimeMs < now - 86400000) continue;
      const fd = openSync(file, "r");
      let meta;
      try {
        const buf = Buffer.alloc(Math.min(stat.size, 1024 * 1024));
        const n = readSync(fd, buf, 0, buf.length, 0);
        const end = buf.subarray(0, n).indexOf(10);
        if (end < 0) continue;
        const record = JSON.parse(buf.subarray(0, end).toString());
        if (record.type !== "session_meta") continue;
        meta = record.payload;
      } finally {
        closeSync(fd);
      }
      const parentId = codexParent(meta, match[1]);
      const parent = parents.get(parentId);
      if (!parent) continue;
      children.push({
        kind: "session",
        agent: "Codex",
        session: match[1],
        source: parent.source,
        path: typeof meta.cwd === "string" ? meta.cwd : parent.path,
        parentId,
        transcript: file,
        discovered: true,
      });
    } catch (error) {
      if (!(error instanceof SyntaxError) && error.code !== "ENOENT")
        throw error;
    }
  }
  return children;
}

function findGrok(session, home) {
  if (!/^[\w-]+$/.test(session)) return;
  const dir = join(home, ".grok/sessions");
  if (!existsSync(dir)) return;
  for (const workspace of readdirSync(dir)) {
    const f = join(dir, workspace, session, "usage.json");
    if (existsSync(f)) return f;
  }
}
// Check the resolved path, not the hook-supplied path. In particular,
// accepting an account must not turn its entire configuration into input.
function isClaudeTranscript(real, home, session) {
  const parts = relative(realpathSync(home), real).split(sep);
  if (parts.at(-1) !== session + ".jsonl" || !statSync(real).isFile())
    return false;
  if (parts[0] === ".claude-accounts" && parts[1] && parts[2] === "projects")
    return true;
  // Resolve the explicitly configured default root too. A symlink inside
  // projects cannot escape that root, even if projects itself is a symlink.
  const projects = join(home, ".claude", "projects");
  return existsSync(projects) && real.startsWith(realpathSync(projects) + sep);
}

export function inspect(data, state, home = homedir()) {
  const { agent, session, path, usageSince } = data;
  const since = agent === "Claude" ? validStarted(usageSince) : undefined;
  if (!state.checked) {
    state.checked = true;
    try {
      state.branch =
        execFileSync("git", ["-C", path, "branch", "--show-current"], {
          encoding: "utf8",
          timeout: 800,
          stdio: ["ignore", "pipe", "ignore"],
        }).trim() || undefined;
    } catch {
      state.branch = undefined;
    } // Sessions outside a checkout have no branch.
  }
  const folder = {
    Claude: ".claude/projects",
    Codex: ".codex/sessions",
    Grok: ".grok/sessions",
  }[agent];
  if (
    agent === "Grok" &&
    !state.found &&
    Date.now() >= (state.retryAfter ?? 0)
  ) {
    state.found = findGrok(session, home);
    state.retryAfter = Date.now() + 30000;
  }
  let file = agent === "Grok" ? state.found : data.transcript;
  if (agent === "Codex" && file) {
    const id = rolloutId(file);
    if (id && id !== session) file = undefined;
  }
  if (!file && agent === "Codex" && /^[a-z0-9-]+$/i.test(session)) {
    const base = join(home, folder);
    if (
      !state.found &&
      Date.now() >= (state.retryAfter ?? 0) &&
      existsSync(base)
    ) {
      state.retryAfter = Date.now() + 30000;
      const match = readdirSync(base, { recursive: true }).find((name) =>
        name.endsWith("-" + session + ".jsonl"),
      );
      if (match) state.found = join(base, match);
    }
    file = state.found;
  }
  if (file && folder && existsSync(file)) {
    const real = realpathSync(file);
    if (
      agent === "Claude"
        ? !isClaudeTranscript(real, home, session)
        : !real.startsWith(realpathSync(join(home, folder)) + sep)
    )
      throw Error("Unexpected usage path");
    if (agent === "Grok") {
      const usage = JSON.parse(readFileSync(real, "utf8"));
      if (usage.sessionId === session && usage.session) {
        state.tokens = usage.session.totalTokens;
        state.cacheReadTokens = tokenCount(usage.session.cachedReadTokens);
        state.model = usage.session.primaryModelId;
      }
    } else if (real.endsWith(".jsonl")) {
      const size = statSync(real).size;
      if (state.file !== real || size < state.offset || state.since !== since)
        Object.assign(state, {
          file: real,
          since,
          offset: 0,
          skippingRecord: false,
          seen: new Map(),
          importedTokens: 0,
          importedCache: 0,
          history: {},
          tokens: undefined,
          cacheReadTokens: undefined,
          contextTokens: undefined,
          contextWindow: undefined,
          started: undefined,
          codexBaseline: undefined,
          codexCacheBaseline: undefined,
          transcriptEnded: undefined,
        });
      const fd = openSync(real, "r");
      let caughtUp;
      try {
        const buf = Buffer.alloc(
          Math.min(size - state.offset, 16 * 1024 * 1024),
        );
        const n = readSync(fd, buf, 0, buf.length, state.offset);
        caughtUp = state.offset + n >= size;
        const end = buf.subarray(0, n).lastIndexOf(10);
        // Large image messages can span several buffers. Codex reports
        // cumulative usage separately, so resume at the next complete line.
        if (end < 0 && n === 16 * 1024 * 1024) {
          if (agent !== "Codex") throw Error("Oversized transcript record");
          state.skippingRecord = true;
          state.offset += n;
        }
        if (end >= 0) {
          const start = state.skippingRecord ? buf.indexOf(10) + 1 : 0;
          state.skippingRecord = false;
          for (const line of buf.subarray(start, end).toString().split("\n")) {
            if (
              !line.includes("usage") &&
              !(
                agent === "Claude" &&
                state.started === undefined &&
                line.includes("timestamp")
              ) &&
              (agent !== "Codex" ||
                !/session_meta|turn_context|token_count|task_started|task_complete|turn_aborted/.test(
                  line,
                ))
            )
              continue;
            let r;
            try {
              r = JSON.parse(line);
            } catch {
              continue;
            }
            const before = state.tokens ?? 0;
            if (agent === "Codex") {
              if (r.type === "session_meta" && r.payload?.id === session) {
                state.parentId = codexParent(r.payload, session);
                state.started ??=
                  transcriptStarted(r.payload.timestamp) ??
                  transcriptStarted(r.timestamp);
              }
              if (
                r.type === "turn_context" &&
                typeof r.payload?.model === "string"
              )
                state.model = r.payload.model;
              if (r.type === "event_msg" || r.type === undefined) {
                const { type, info } = r.payload ?? {};
                if (type === "task_started") state.transcriptEnded = false;
                if (type === "task_complete" || type === "turn_aborted")
                  state.transcriptEnded = true;
                if (type === "token_count" && info) {
                  const total = tokenCount(
                    info.total_token_usage?.total_tokens,
                  );
                  const last = tokenCount(info.last_token_usage?.total_tokens);
                  const cached = tokenCount(
                    info.total_token_usage?.cached_input_tokens,
                  );
                  const lastCached = tokenCount(
                    info.last_token_usage?.cached_input_tokens,
                  );
                  if (last !== undefined) {
                    state.contextTokens = last;
                    state.contextWindow = contextSize(
                      info.model_context_window,
                    );
                  }
                  if (total === undefined) continue;
                  const fork = state.parentId ?? data.parentId;
                  // A fork may begin with cumulative usage carried from its parent.
                  if (
                    fork &&
                    state.codexBaseline === undefined &&
                    last !== undefined &&
                    last <= total
                  ) {
                    state.codexBaseline = total - last;
                    if (state.codexBaseline === 0) state.codexCacheBaseline = 0;
                    else if (
                      cached !== undefined &&
                      lastCached !== undefined &&
                      lastCached <= cached
                    )
                      state.codexCacheBaseline = cached - lastCached;
                  }
                  if (!fork || state.codexBaseline !== undefined)
                    state.tokens = Math.max(
                      before,
                      total - (state.codexBaseline ?? 0),
                    );
                  if (
                    cached !== undefined &&
                    (!fork || state.codexCacheBaseline !== undefined)
                  )
                    state.cacheReadTokens = Math.max(
                      state.cacheReadTokens ?? 0,
                      cached - (state.codexCacheBaseline ?? 0),
                    );
                }
              }
            }
            if (agent === "Claude" && r.sessionId === session)
              state.started ??= transcriptStarted(r.timestamp);
            if (
              agent === "Claude" &&
              r.sessionId === session &&
              r.message?.usage &&
              r.message.id
            ) {
              // A resumed transcript contains older turns. The counter floor
              // stays fixed across resumes, unlike the displayed run start.
              const at = transcriptStarted(r.timestamp);
              if (since !== undefined && at !== undefined && at < since)
                continue;
              const u = r.message.usage;
              const previous = state.seen.get(r.message.id);
              const cached = tokenCount(u.cache_read_input_tokens);
              const count =
                (u.input_tokens ?? 0) +
                (u.output_tokens ?? 0) +
                (u.cache_read_input_tokens ?? 0) +
                (u.cache_creation_input_tokens ?? 0);
              state.tokens =
                (state.tokens ?? 0) + count - (previous?.count ?? 0);
              if (cached !== undefined)
                state.cacheReadTokens =
                  (state.cacheReadTokens ?? 0) +
                  cached -
                  (previous?.cached ?? 0);
              const imported =
                state.importBefore &&
                Date.parse(r.timestamp) < state.importBefore;
              if (imported || previous?.imported) {
                state.importedTokens +=
                  (imported ? count : 0) -
                  (previous?.imported ? previous.count : 0);
                state.importedCache +=
                  (imported ? (cached ?? previous?.cached ?? 0) : 0) -
                  (previous?.imported ? (previous.cached ?? 0) : 0);
              }
              state.seen.set(r.message.id, {
                imported,
                count,
                cached: cached ?? previous?.cached,
              });
              // This is one request, not the sum of the conversation. Models
              // can have different limits, so use only a reported denominator.
              state.contextTokens = count;
              state.model = r.message.model;
            }
            const minute = Math.floor(Date.parse(r.timestamp) / 60000);
            if (
              Number.isFinite(minute) &&
              minute >= Math.floor(Date.now() / 60000) - 59 &&
              state.tokens > before
            ) {
              state.history[minute] =
                (state.history[minute] ?? 0) + state.tokens - before;
            }
          }
          state.offset += end + 1;
        }
      } finally {
        closeSync(fd);
      }
      state.transcriptPending = !caughtUp;
    }
  }
  const history = Object.fromEntries(
    Object.entries(state.history ?? {}).filter(
      ([m]) => Number(m) >= Math.floor(Date.now() / 60000) - 59,
    ),
  );
  const { discovered, usageSince: _since, ...report } = data;
  return {
    ...report,
    started: validStarted(state.started) ?? validStarted(data.started),
    cacheReadTokens: state.cacheReadTokens ?? tokenCount(data.cacheReadTokens),
    contextTokens: state.contextTokens ?? tokenCount(data.contextTokens),
    contextWindow:
      agent === "Codex" && state.contextTokens !== undefined
        ? state.contextWindow
        : contextSize(data.contextWindow),
    history,
    model:
      agent === "Codex"
        ? (state.model ?? data.model)
        : (data.model ?? state.model),
    parentId: state.parentId ?? data.parentId,
    ended:
      discovered && !data.ended
        ? state.transcriptPending
          ? undefined
          : state.transcriptEnded
        : data.ended,
    branch: state.branch,
    tokens: state.tokens ?? data.tokens,
  };
}

// A saved gross total and a cache counter from a partially scanned transcript
// do not describe the same instant. Publish only a complete snapshot.
export function inspectComplete(data, state, home = homedir()) {
  let report;
  do {
    const previous = state.offset;
    report = inspect(data, state, home);
    if (state.transcriptPending && previous === state.offset)
      throw Error("Transcript read made no progress");
  } while (state.transcriptPending);
  return report;
}
