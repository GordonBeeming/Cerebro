import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { discoverCodexChildren, inspect } from "../collector/inspect.mjs";
import { registration } from "../collector/register.mjs";

test("Codex discovers only linked rollouts and reports their own usage and lifecycle", (t) => {
  const home = mkdtempSync(join(process.cwd(), ".cerebro-discovery-"));
  t.after(() => rmSync(home, { recursive: true }));
  const dir = join(home, ".codex/sessions");
  mkdirSync(dir, { recursive: true });
  const parent = "018d0000-0000-7000-8000-000000000001";
  const child = "018d0000-0000-7000-8000-000000000002";
  const unrelated = "018d0000-0000-7000-8000-000000000003";
  const rollout = (id) => join(dir, "rollout-" + id + ".jsonl");
  const started = "2025-01-01T12:01:02.345Z";
  const record = (type, payload) =>
    JSON.stringify({ type, payload, timestamp: new Date().toISOString() }) +
    "\n";
  const meta = (id, parentId) =>
    record("session_meta", {
      id,
      timestamp: started,
      session_id: parent,
      cwd: home,
      source: { subagent: { thread_spawn: { parent_thread_id: parentId } } },
    });
  const tokenCount = (total, last, cached, lastCached) =>
    record("event_msg", {
      type: "token_count",
      info: {
        total_token_usage: { total_tokens: total, cached_input_tokens: cached },
        last_token_usage: {
          total_tokens: last,
          cached_input_tokens: lastCached,
        },
        model_context_window: 128000,
      },
    });
  writeFileSync(rollout(unrelated), meta(unrelated, unrelated));
  writeFileSync(
    rollout(child),
    meta(child, parent) +
      record("event_msg", { type: "task_started" }) +
      record("turn_context", { model: "gpt-test" }) +
      tokenCount(1025, 25, 510, 10) +
      tokenCount(1040, 15, 514, 4) +
      record("event_msg", { type: "task_complete" }),
  );

  assert.deepEqual(discoverCodexChildren(new Map(), home), []);
  const children = discoverCodexChildren(
    new Map([[parent, { source: "Local", path: home }]]),
    home,
  );
  assert.equal(children.length, 1);
  const [session] = children;
  assert.equal(session.session, child);
  assert.equal(session.parentId, parent);
  const state = {};
  const first = inspect(session, state, home);
  assert.equal(first.model, "gpt-test");
  assert.equal(first.ended, true);
  assert.equal(first.tokens, 40);
  assert.equal(first.cacheReadTokens, 14);
  assert.equal(first.contextTokens, 15);
  assert.equal(first.contextWindow, 128000);
  assert.equal(first.started, Math.floor(Date.parse(started) / 1000));
  assert.equal(
    Object.values(first.history).reduce((a, b) => a + b),
    40,
  );

  appendFileSync(rollout(child), record("event_msg", { type: "task_started" }));
  assert.equal(inspect(session, state, home).ended, false);
  const registered = inspect(
    { agent: "Codex", session: child, transcript: rollout(child), path: home },
    {},
    home,
  );
  assert.equal(registered.parentId, parent);
  assert.equal(registered.model, "gpt-test");

  writeFileSync(
    rollout(parent),
    meta(parent, undefined) + tokenCount(7100, 100, 6000, 10),
  );
  const parentState = {};
  for (const transcript of [rollout(child), rollout(parent), rollout(child)]) {
    const report = inspect(
      { agent: "Codex", session: parent, transcript, path: home },
      parentState,
      home,
    );
    assert.equal(report.tokens, 7100);
    assert.equal(report.cacheReadTokens, 6000);
    assert.equal(report.parentId, undefined);
  }
});

test("Claude uses the first valid timestamp made by the registered session", (t) => {
  const home = mkdtempSync(join(process.cwd(), ".cerebro-discovery-"));
  t.after(() => rmSync(home, { recursive: true }));
  const dir = join(home, ".claude/projects");
  mkdirSync(dir, { recursive: true });
  const transcript = join(dir, "session.jsonl");
  const record = (sessionId, timestamp) =>
    JSON.stringify({ sessionId, timestamp, type: "user" }) + "\n";
  const data = { agent: "Claude", session: "session", transcript, path: home };
  const state = {};
  writeFileSync(
    transcript,
    record("other", "2025-01-01T12:00:00Z") +
      record("session", "0") +
      record("session", "2999-01-01T12:00:00Z"),
  );
  assert.equal(inspect(data, state, home).started, undefined);

  const started = "2025-01-01T12:00:01.245Z";
  appendFileSync(
    transcript,
    record("session", started) + record("session", "2025-01-01T12:00:02Z"),
  );
  assert.equal(
    inspect(data, state, home).started,
    Math.floor(Date.parse(started) / 1000),
  );
});

test("registration accepts only valid Unix start seconds", () => {
  const start = Math.floor(Date.now() / 1000) - 1;
  const register = (started) =>
    registration("Codex", "SessionStart", { session_id: "session", started });
  for (const started of [0, -1, start + 0.5, String(start), start + 60])
    assert.equal(register(started).started, undefined);
  assert.equal(register(start).started, start);
});

test("Claude counts cached reads once and keeps cache writes in gross usage", (t) => {
  const home = mkdtempSync(join(process.cwd(), ".cerebro-discovery-"));
  t.after(() => rmSync(home, { recursive: true }));
  const dir = join(home, ".claude/projects");
  mkdirSync(dir, { recursive: true });
  const transcript = join(dir, "session.jsonl");
  const usage = (output_tokens) =>
    JSON.stringify({
      sessionId: "session",
      message: {
        id: "message",
        usage: {
          input_tokens: 2,
          output_tokens,
          cache_creation_input_tokens: 3,
          cache_read_input_tokens: 100,
        },
      },
    }) + "\n";
  writeFileSync(transcript, usage(1) + usage(5));
  const result = inspect(
    { agent: "Claude", session: "session", transcript, path: home },
    {},
    home,
  );
  assert.equal(result.tokens, 110);
  assert.equal(result.cacheReadTokens, 100);
  assert.equal(result.contextTokens, 110);
  assert.equal(result.contextWindow, undefined);
});

test("Grok reports cached reads from matching session usage", (t) => {
  const home = mkdtempSync(join(process.cwd(), ".cerebro-discovery-"));
  t.after(() => rmSync(home, { recursive: true }));
  const dir = join(home, ".grok/sessions/workspace/session");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "usage.json"),
    JSON.stringify({
      sessionId: "session",
      session: { totalTokens: 1000, cachedReadTokens: 125 },
    }),
  );
  const result = inspect(
    { agent: "Grok", session: "session", path: home },
    {},
    home,
  );
  assert.equal(result.tokens, 1000);
  assert.equal(result.cacheReadTokens, 125);
  assert.equal(result.contextTokens, undefined);
  assert.equal(result.contextWindow, undefined);
});
test("collector never publishes the cache baseline from a partial transcript", async (t) => {
  const { inspectComplete } = await import("../collector/inspect.mjs");
  const home = mkdtempSync(join(process.cwd(), ".cerebro-discovery-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, ".codex/sessions");
  mkdirSync(dir, { recursive: true });
  const transcript = join(dir, "large.jsonl");
  const record = (total, cached) =>
    JSON.stringify({
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            total_tokens: total,
            cached_input_tokens: cached,
          },
        },
      },
    }) + "\n";
  writeFileSync(
    transcript,
    record(100, 84) +
      ('{"data":"' + "x".repeat(8192) + '"}\n').repeat(2048) +
      record(300, 276),
  );
  const state = {};
  const report = inspectComplete(
    { agent: "Codex", path: home, session: "large", transcript },
    state,
    home,
  );
  assert.equal(report.tokens, 300);
  assert.equal(report.cacheReadTokens, 276);
  assert.equal(state.transcriptPending, false);
});

test("Codex resumes counting after a large image record split across polls", async (t) => {
  const { inspectComplete } = await import("../collector/inspect.mjs");
  const home = mkdtempSync(join(process.cwd(), ".cerebro-discovery-"));
  t.after(() => rmSync(home, { recursive: true }));
  const dir = join(home, ".codex/sessions");
  mkdirSync(dir, { recursive: true });
  const transcript = join(dir, "rollout-large.jsonl");
  const data = { agent: "Codex", session: "large", transcript };
  const state = {};
  writeFileSync(transcript, '{"image":"' + "A".repeat(17 * 1024 * 1024));
  inspectComplete(data, state, home);
  appendFileSync(
    transcript,
    '"}\n{"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":980}}}}\n',
  );
  assert.equal(inspectComplete(data, state, home).tokens, 980);
  assert.equal(inspectComplete(data, state, home).tokens, 980);
});

test("Claude alternate accounts keep conversation age, run age, and usage independent", (t) => {
  const home = mkdtempSync(join(process.cwd(), ".cerebro-discovery-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, ".claude-accounts", "secondary", "projects", "repo");
  mkdirSync(dir, { recursive: true });
  const transcript = join(dir, "session.jsonl");
  const since = Math.floor(Date.now() / 1000) - 100;
  const record = (id, at, tokens) =>
    JSON.stringify({
      sessionId: "session",
      timestamp: at ? new Date(at * 1000).toISOString() : undefined,
      message: {
        id,
        model: "test",
        usage: {
          input_tokens: tokens,
          cache_read_input_tokens: 20,
          cache_creation_input_tokens: 3,
          output_tokens: 2,
        },
      },
    }) + "\n";
  writeFileSync(
    transcript,
    record("old", since - 86400, 500) +
      record("first", since, 15) +
      record("first", since, 15),
  );
  const state = {};
  const data = {
    agent: "Claude",
    session: "session",
    path: home,
    transcript,
    usageSince: since,
    runStarted: since,
  };
  const first = inspect(data, state, home);
  assert.equal(first.started, since - 86400);
  assert.equal(first.runStarted, since);
  assert.equal(first.tokens, 40);
  assert.equal(first.cacheReadTokens, 20);
  assert.equal(first.contextTokens, 40);
  assert.equal(first.contextWindow, undefined);
  assert.equal("usageSince" in first, false);
  appendFileSync(
    transcript,
    record("second", since + 1, 17) + record("second", since + 2, 25),
  );
  const resumed = inspect(
    { ...data, runStarted: since + 1, contextWindow: 500 },
    state,
    home,
  );
  assert.equal(resumed.tokens, 90);
  assert.equal(resumed.cacheReadTokens, 40);
  assert.equal(resumed.contextTokens, 50);
  assert.equal(resumed.contextWindow, 500);
  assert.equal(resumed.runStarted, since + 1);
  assert.equal(
    Object.values(resumed.history).reduce((a, b) => a + b, 0),
    90,
  );
  assert.equal(
    inspect({ ...data, usageSince: since + 1 }, state, home).tokens,
    50,
  );
  appendFileSync(transcript, record("third", null, 10));
  assert.equal(inspect(data, {}, home).tokens, 125);
});

test("Claude account transcript roots reject symlink escapes and mismatched files", (t) => {
  const home = mkdtempSync(join(process.cwd(), ".cerebro-discovery-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, ".claude-accounts", "secondary");
  const dir = join(root, "projects");
  mkdirSync(dir, { recursive: true });
  const outside = join(root, "session.jsonl");
  writeFileSync(outside, "{}\n");
  const link = join(dir, "session.jsonl");
  symlinkSync(outside, link);
  const other = join(dir, "other.jsonl");
  writeFileSync(other, "{}\n");
  for (const transcript of [outside, link, other])
    assert.throws(
      () =>
        inspect(
          { agent: "Claude", session: "session", path: home, transcript },
          {},
          home,
        ),
      /Unexpected usage path/,
    );
});

test("Claude compaction preserves the current run", () => {
  const data = registration("Claude", "SessionStart", {
    session_id: "test",
    source: "compact",
  });
  assert.equal(data.event, "Compact");
  assert.equal(data.source, "Local");
  assert.equal(
    registration("Claude", "SessionStart", {
      session_id: "test",
      source: "resume",
    }).event,
    "SessionStart",
  );
});
test("Claude allows a symlinked default projects folder but rejects links outside it", (t) => {
  const home = mkdtempSync(join(process.cwd(), ".cerebro-discovery-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, "alternate");
  mkdirSync(dir);
  mkdirSync(join(home, ".claude"));
  const projects = join(home, ".claude", "projects");
  symlinkSync(dir, projects);
  const transcript = join(projects, "session.jsonl");
  writeFileSync(
    transcript,
    JSON.stringify({
      sessionId: "session",
      message: { id: "one", usage: { input_tokens: 7 } },
    }) + "\n",
  );
  const data = { agent: "Claude", session: "session", transcript, path: home };
  assert.equal(inspect(data, {}, home).tokens, 7);
  const outside = join(home, "other.jsonl");
  writeFileSync(outside, "{}\n");
  const escaped = join(projects, "other.jsonl");
  symlinkSync(outside, escaped);
  assert.throws(
    () => inspect({ ...data, session: "other", transcript: escaped }, {}, home),
    /Unexpected usage path/,
  );
});
