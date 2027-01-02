import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  appendFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { registration } from "../collector/register.mjs";
import { inspect } from "../collector/inspect.mjs";
import { HubConnectionBuilder } from "@microsoft/signalr";
const home = mkdtempSync(join(tmpdir(), "cerebro-test-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const url = "http://127.0.0.1:" + port;
const env = {
  ...process.env,
  HOME: home,
  CerebroPort: String(port),
  ASPNETCORE_ENVIRONMENT: "Development",
  Cerebro__LocalOnly: "true",
  Azure__SignalR__ConnectionString: "",
  ConnectionStrings__cerebro: process.env.ConnectionStrings__cerebro,
  CEREBRO_URL: url,
  CEREBRO_SKIP_QUOTAS: "1",
  CEREBRO_HOME: join(home, ".cerebro"),
};
const state = async () => (await fetch(url + "/api/v1/state")).json();
async function until(fn) {
  for (let i = 0; i < 350; i++) {
    if (await fn()) return;
    await wait(100);
  }
  assert.fail("Condition timed out");
}
const post = async (data, status = 200) => {
  const r = await fetch(url + "/api/v1/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: randomUUID(), ...data }),
  });
  assert.equal(r.status, status, JSON.stringify(data));
  return r.json();
};
test("hook installation preserves existing settings and can be repeated", () => {
  const file = join(home, ".claude/settings.json");
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({ hooks: { Stop: [{ hooks: [{ command: "existing" }] }] } }),
  );
  for (const args of [[], [], ["--remove"]]) {
    execFileSync(
      process.execPath,
      ["collector/install.mjs", "--apply", ...args],
      { env },
    );
    const hooks = JSON.parse(readFileSync(file)).hooks;
    assert.equal(hooks.Stop.length, args.length ? 1 : 2);
    assert.equal(hooks.Stop[0].hooks[0].command, "existing");
    for (const rel of [
      ".claude/settings.json",
      ".codex/hooks.json",
      ".grok/hooks/cerebro.json",
    ]) {
      const permission = JSON.parse(readFileSync(join(home, rel))).hooks
        .PermissionRequest;
      assert.equal(permission?.length, args.length ? undefined : 1);
    }
    assert.equal(
      JSON.parse(readFileSync(join(home, ".gemini/config/hooks.json"))).cerebro
        ?.PermissionRequest,
      undefined,
    );
  }
});
test("metadata whitelist and provider counters", () => {
  const r = registration("Antigravity", "PreInvocation", {
    conversationId: "c1",
    workspacePaths: ["/work"],
    prompt: "private",
  });
  assert.equal(r.session, "c1");
  assert(!JSON.stringify(r).includes("private"));
  const dir = join(home, ".claude/projects/a");
  mkdirSync(dir, { recursive: true });
  const transcript = join(dir, "test.jsonl");
  const line =
    JSON.stringify({
      sessionId: "test",
      message: {
        id: "one",
        usage: {
          input_tokens: 42,
          output_tokens: 10,
          cache_read_input_tokens: 6,
        },
      },
    }) + "\n";
  writeFileSync(transcript, line + line);
  assert.equal(
    inspect(
      { agent: "Claude", session: "test", path: home, transcript },
      {},
      home,
    ).tokens,
    58,
  );
  const grok = join(home, ".grok/sessions/test/s1");
  mkdirSync(grok, { recursive: true });
  writeFileSync(
    join(grok, "usage.json"),
    JSON.stringify({ sessionId: "s1", session: { totalTokens: 88 } }),
  );
  assert.equal(
    inspect({ agent: "Grok", session: "s1", path: home }, {}, home).tokens,
    88,
  );
});
test("SQL Server, workflow inheritance, real SignalR, local hook and incremental collection", async (t) => {
  const server = spawn("dotnet", ["bin/Debug/net11.0/Cerebro.dll"], {
    env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  t.after(() => server.kill());
  await until(() =>
    state().then(
      () => true,
      () => false,
    ),
  );
  const hub = new HubConnectionBuilder().withUrl(url + "/live").build();
  let changes = 0;
  hub.on("changed", () => changes++);
  await hub.start();
  t.after(() => hub.stop());
  assert.equal(
    (
      await fetch(url + "/api/v1/state", {
        headers: { Origin: "https://foreign.example" },
      })
    ).status,
    403,
  );
  await post({
    kind: "workflow",
    path: "",
    version: 1,
    workflow: { Review: "Merging" },
  });
  const issue = {
    key: randomUUID(),
    kind: "create",
    title: "Review",
    path: "/workspace/app",
    status: "Review",
  };
  const { id } = await post(issue);
  assert.equal((await state()).showCacheReads, false);
  const showCacheReads = {
    key: randomUUID(),
    kind: "display",
    showCacheReads: true,
  };
  await post(showCacheReads);
  assert.equal((await state()).showCacheReads, true);
  await post({ kind: "display", showCacheReads: false });
  await post(showCacheReads);
  assert.equal((await state()).showCacheReads, false);
  assert.equal((await post(issue)).id, id);
  const { id: relatedId } = await post({
    kind: "create",
    title: "Subdir",
    path: "/workspace/app/src",
  });
  assert.equal((await state()).projects.length, 2);
  await post(
    { kind: "workflow", path: "/workspace/app", version: 1, workflow: {} },
    400,
  );
  await post({ kind: "move", ticket: id, version: 1, status: "Done" });
  await post({ kind: "move", ticket: id, version: 1, status: "New" }, 409);
  const cloud = {
    kind: "session",
    ticket: id,
    agent: "Claude",
    source: "Cloud",
    session: "a",
    tokens: 20,
    started: (await state()).now - 120,
  };
  await post(cloud);
  await post({ ...cloud, started: cloud.started + 10 });
  await post({ ...cloud, started: 0 }, 400);
  await post({ ...cloud, tokens: 2 }, 409);
  await post({
    kind: "quota",
    agent: "Claude",
    limits: [{ name: "Weekly", used: 42 }],
  });
  const dir = join(home, ".codex/sessions");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "s.jsonl");
  const line = (n) =>
    JSON.stringify({
      payload: {
        type: "token_count",
        info: { total_token_usage: { total_tokens: n } },
      },
    }) + "\n";
  writeFileSync(file, line(100));
  execFileSync(
    process.execPath,
    ["collector/register.mjs", "Codex", "SessionStart"],
    {
      env,
      input: JSON.stringify({
        session_id: "s",
        cwd: "/workspace/app",
        transcript_path: file,
        conversation_id: "conv",
        prompt: "private",
      }),
    },
  );
  const service = spawn(process.execPath, ["collector/service.mjs"], {
    env,
    stdio: "inherit",
  });
  t.after(() => service.kill());
  await until(async () => (await state()).sessions.length === 2);
  appendFileSync(file, line(130));
  await until(async () =>
    (await state()).sessions.some((s) => s.tokens === 130),
  );
  const localLink = {
    kind: "link",
    ticket: id,
    session: "s",
    agent: "Codex",
    source: "Local",
  };
  await post(localLink);
  await post({ ...localLink, ticket: relatedId });
  await post({ ...localLink, ticket: relatedId });
  const result = await state();
  assert.deepEqual(
    result.links.map(({ agent, ticket }) => [agent, ticket]),
    [
      ["Claude", id],
      ["Codex", id],
      ["Codex", relatedId],
    ],
  );
  assert.equal(
    result.sessions.find(({ agent }) => agent === "Claude").started,
    cloud.started,
  );
  await post({ ...cloud, started: cloud.started - 10 });
  assert.equal(
    (await state()).sessions.find(({ agent }) => agent === "Claude").started,
    cloud.started - 10,
  );
  assert.equal(
    result.usage.reduce((n, x) => n + x.tokens, 0),
    50,
  );
  assert.deepEqual(
    result.samples
      .map(({ agent, ticket, path, tokens }) => ({
        agent,
        ticket,
        path,
        tokens,
      }))
      .sort((a, b) => a.agent.localeCompare(b.agent)),
    [
      { agent: "Claude", ticket: id, path: "/workspace/app", tokens: 20 },
      { agent: "Codex", ticket: id, path: "/workspace/app", tokens: 30 },
    ],
  );
  assert(
    result.samples.every(
      ({ second }) => Number.isInteger(second) && second <= result.now,
    ),
  );
  assert(result.sessions.every((s) => s.ticket === id));
  assert(result.sessions.some((s) => s.conversationId === "conv"));
  assert(!JSON.stringify(result).includes("private"));
  assert.equal(result.quotas.length, 1);
  assert(changes > 4);

  await post({ ...localLink, kind: "unlink" }, 400);
  await post({ ...localLink, kind: "unlink", ticket: relatedId }, 400);
  await post({ ...localLink, kind: "session", ticket: relatedId, tokens: 130 });
  const preserved = await state();
  assert.equal(
    preserved.sessions.find(({ session }) => session === "s").ticket,
    id,
  );
  assert.deepEqual(preserved.links, result.links);

  const minute = Math.floor(result.now / 60);
  const imported = {
    ...cloud,
    agent: "Grok",
    tokens: 100,
    history: { [minute - 61]: 60, [minute - 63]: 40 },
  };
  await post(imported);
  assert.deepEqual(
    (await state()).usage.filter(({ agent }) => agent === "Grok"),
    [
      {
        minute: minute - 61,
        agent: "Grok",
        ticket: id,
        path: "/workspace/app",
        tokens: 60,
        fresh: null,
      },
    ],
  );
  assert(!(await state()).samples.some(({ agent }) => agent === "Grok"));
  const live = { ...imported, tokens: 110, key: randomUUID() };
  await post(live);
  await post(live);
  assert.equal(
    (await state()).samples
      .filter(({ agent }) => agent === "Grok")
      .reduce((total, { tokens }) => total + tokens, 0),
    10,
  );
  const idle = { ...cloud, source: "Local" };
  await post({
    ...idle,
    history: { [Math.floor((await state()).now / 60)]: 20 },
  });
  const recent = await state();
  assert.deepEqual(
    recent.recent
      .map(({ second, ...sample }) => sample)
      .sort((a, b) => a.agent.localeCompare(b.agent)),
    [
      {
        agent: "Claude",
        source: "Cloud",
        session: "a",
        tokens: 20,
        fresh: null,
        cache: null,
      },
      {
        agent: "Codex",
        source: "Local",
        session: "s",
        tokens: 30,
        fresh: null,
        cache: null,
      },
      {
        agent: "Grok",
        source: "Cloud",
        session: "a",
        tokens: 10,
        fresh: null,
        cache: null,
      },
    ],
  );
  assert(
    recent.recent.every(
      ({ second }) =>
        Number.isInteger(second) &&
        second > recent.now - 95 &&
        second <= recent.now,
    ),
  );
  await post({ ...cloud, ended: true });
  const ended = await state();
  assert(!ended.recent.some(({ agent }) => agent === "Claude"));
  assert(ended.samples.some(({ agent }) => agent === "Claude"));
  await post({ ...idle, tokens: 25 });
  assert.deepEqual(
    (await state()).recent
      .filter(({ agent }) => agent === "Claude")
      .map(({ second, ...sample }) => sample),
    [
      {
        agent: "Claude",
        source: "Local",
        session: "a",
        tokens: 5,
        fresh: null,
        cache: null,
      },
    ],
  );

  const cloudSession = async () =>
    (await state()).sessions.find(
      (row) =>
        row.agent === cloud.agent &&
        row.source === cloud.source &&
        row.session === cloud.session,
    );
  const permission = registration("Claude", "PermissionRequest", {
    session_id: cloud.session,
    cwd: "/workspace/app",
    tool_name: "Bash",
    tool_input: { command: "private" },
  });
  await post({ ...cloud, summary: "Review deployment logs" });
  await post(cloud);
  assert.equal((await cloudSession()).summary, "Review deployment logs");
  const editSummary = { ...cloud, kind: "summary", summary: "Verify staging" };
  await post(editSummary);
  assert.equal((await cloudSession()).summary, "Verify staging");
  await post({ ...editSummary, session: "missing" }, 400);
  await post({ ...editSummary, summary: "x".repeat(241) }, 400);
  await post({ ...editSummary, summary: "x\ny" }, 400);
  await post({ ...editSummary, summary: "" });
  assert.equal((await cloudSession()).summary, null);
  assert(!JSON.stringify(permission).includes("private"));
  await post({ ...permission, source: cloud.source });
  const since = (await cloudSession()).attentionSince;
  assert(Number.isInteger(since));
  await until(() => Math.floor(Date.now() / 1000) > since);
  await post({ ...cloud, event: "Usage" });
  assert.equal((await cloudSession()).attentionSince, since);
  await post({ ...cloud, event: "PermissionRequest" });
  const renewed = await cloudSession();
  assert.equal(renewed.attention, "Waiting on you");
  assert(renewed.attentionSince > since);
  await post({ ...cloud, event: "WaitingOnYou" });
  assert.equal((await cloudSession()).attention, "Waiting on you");
  await post({ ...cloud, event: "Stop" });
  assert.equal((await cloudSession()).attention, null);
  await post({ ...cloud, event: "Usage" });
  assert.equal((await cloudSession()).attention, null);
  for (const [event, attention] of [
    ["Blocked", "Blocked"],
    ["WaitingOnOthers", "Waiting on others"],
    ["ReadyToMerge", "Ready to merge"],
  ]) {
    await post({ ...cloud, event });
    const session = await cloudSession();
    assert.equal(session.attention, attention);
    assert(session.attentionSince > since);
  }
  for (const event of [
    "UserPromptSubmit",
    "PreInvocation",
    "PostToolUse",
    "SessionEnd",
    "SessionStart",
    "Resumed",
  ]) {
    await post({ ...cloud, event: "Blocked" });
    await post({ ...cloud, event });
    const session = await cloudSession();
    assert.equal(session.ended, event === "SessionEnd" ? 1 : 0);
    assert.equal(session.attention, null);
    assert.equal(session.attentionSince, null);
  }

  const cacheReport = {
    ...cloud,
    agent: "Antigravity",
    tokens: 40,
    cacheReadTokens: 15,
    contextTokens: 32,
    contextWindow: 200,
  };
  await post({ ...cloud, agent: cacheReport.agent });
  await post(cacheReport);
  assert(
    (await state()).usage
      .filter(({ agent }) => agent === cacheReport.agent)
      .every(({ fresh }) => fresh === null),
  );
  await post({
    ...cacheReport,
    tokens: 60,
    cacheReadTokens: 30,
    contextTokens: 45,
  });
  const cached = await state();
  for (const rows of [cached.usage, cached.samples, cached.recent]) {
    const claude = rows.filter(({ agent }) => agent === cacheReport.agent);
    assert.equal(
      claude.reduce((total, row) => total + row.tokens, 0),
      60,
    );
    assert.equal(
      claude.reduce((total, row) => total + (row.fresh ?? 0), 0),
      5,
    );
  }
  for (const rows of [cached.samples, cached.recent]) {
    const cacheReads = rows.filter(({ agent }) => agent === cacheReport.agent);
    assert.equal(
      cacheReads.reduce((total, row) => total + (row.cache ?? 0), 0),
      15,
    );
  }
  const { cacheReadTokens, contextTokens, contextWindow } =
    cached.sessions.find(({ agent }) => agent === cacheReport.agent);
  assert.deepEqual(
    [cacheReadTokens, contextTokens, contextWindow],
    [30, 45, 200],
  );
  const opened = (await state()).now - 20;
  const run = {
    kind: "session",
    agent: "Claude",
    source: "Local",
    session: "resumed",
    event: "SessionStart",
    path: "/home/user",
    started: opened - 999,
    runStarted: opened,
  };
  await post(run);
  const usage = {
    ...run,
    path: "/home/user/worktrees/org/repo/task",
    repository: "/home/user/github/org/repo",
    model: "claude-sonnet-5-6",
    event: "Usage",
    tokens: 400,
    cacheReadTokens: 300,
    contextTokens: 400,
    contextWindow: 1000000,
  };
  await post(usage);
  const measured = await state();
  const sample = measured.samples.find((x) => x.model === usage.model);
  assert.equal(sample.fresh, 100);
  assert.equal(sample.cache, 300);
  assert.equal(sample.path, usage.repository);
  await post({ ...usage, runStarted: opened + 10, event: "SessionStart" });
  const resumed = (await state()).sessions.find(
    (x) => x.session === run.session,
  );
  assert.equal(resumed.started, run.started);
  assert.equal(resumed.runStarted, opened + 10);
  await post({ ...usage, event: "SessionEnd", ended: true });
  const closed = (await state()).sessions.find(
    (s) => s.session === run.session,
  );
  await post({
    ...run,
    event: "Metadata",
    model: "claude-opus-5-6",
    occurredAt: closed.updated + 1,
  });
  const refreshed = (await state()).sessions.find(
    (s) => s.session === run.session,
  );
  assert.equal(refreshed.model, "claude-opus-5-6");
  assert.equal(refreshed.contextWindow, null);
  assert.equal(refreshed.contextTokens, null);
  assert.equal(refreshed.updated, closed.updated);
  assert.equal(refreshed.ended, 1);
  await post({ ...usage, event: "Metadata", occurredAt: closed.updated });
  const stillClosed = (await state()).sessions.find(
    (s) => s.session === run.session,
  );
  assert.equal(stillClosed.model, "claude-opus-5-6");
  assert.equal(stillClosed.contextWindow, null);
  assert(!(await state()).events.some((e) => e.detail.includes("Metadata")));
  const baseline = {
    ...usage,
    session: "recovered",
    baseline: true,
    event: "Metadata",
  };
  await post({ ...run, session: "recovered" });
  await post(baseline);
  const recovered = await state();
  assert.equal(
    recovered.sessions.find((x) => x.session === "recovered").tokens,
    400,
  );
  assert.equal(
    recovered.samples
      .filter((x) => x.model === usage.model)
      .reduce((n, x) => n + x.tokens, 0),
    400,
  );
  const mixed = {
    ...usage,
    session: "mixed",
    occurredAt: recovered.now,
    tokens: 100,
    cacheReadTokens: 0,
  };
  await post(mixed);
  await post({ ...mixed, model: "claude-opus-5-6", tokens: 200 });
  const split = (await state()).samples.filter(
    (s) => s.path === usage.repository,
  );
  assert.equal(
    split
      .filter((x) => x.model === usage.model)
      .reduce((n, x) => n + x.tokens, 0),
    500,
  );
  assert.equal(
    split
      .filter((x) => x.model === "claude-opus-5-6")
      .reduce((n, x) => n + x.tokens, 0),
    100,
  );
  await post({
    ...mixed,
    tokens: 200,
    model: "claude-opus-5-6",
    event: "SessionStart",
    runStarted: recovered.now,
    contextWindow: null,
    contextTokens: null,
  });
  assert.equal(
    (await state()).sessions.find((s) => s.session === "mixed").contextWindow,
    null,
  );
});
test("cloud endpoints reject anonymous and write-only dashboard access", async (t) => {
  const api = randomUUID();
  const url = "http://127.0.0.1:" + (port + 2);
  const server = spawn("dotnet", ["bin/Debug/net11.0/Cerebro.dll"], {
    stdio: "inherit",
    env: {
      ...env,
      ASPNETCORE_ENVIRONMENT: "Production",
      ASPNETCORE_URLS: url,
      Auth0__Domain: "test.invalid",
      Auth0__ClientId: "test-spa",
      Auth0__Audience: "urn:test",
      Auth0__OwnerSubject: "test|owner",
      Cerebro__IngestionKey: api,
    },
  });
  t.after(() => server.kill());
  await until(() =>
    fetch(url + "/health/ready").then(
      (r) => r.ok,
      () => false,
    ),
  );
  const get = (path, key = false) =>
    fetch(url + path, {
      headers: key ? { Authorization: "Bearer " + api } : {},
    });
  const send = (path, body) =>
    fetch(url + path, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + api,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  assert.equal((await get("/api/v1/state")).status, 401);
  assert.equal((await get("/api/v1/state", true)).status, 401);
  assert.equal((await send("/live/negotiate", {})).status, 401);
  assert.equal(
    (
      await send("/api/v1/events", {
        key: randomUUID(),
        kind: "workflow",
        path: "",
        version: 1,
      })
    ).status,
    403,
  );
  const issue = {
    key: randomUUID(),
    kind: "create",
    title: "Cloud",
    path: "/agent",
  };
  const responses = await Promise.all(
    Array.from({ length: 4 }, () => send("/api/v1/events", issue)),
  );
  for (const r of responses) {
    assert.equal(r.status, 200);
    assert.equal((await r.json()).id, 1);
  }
  assert.equal(
    (
      await send("/api/v1/events", {
        key: randomUUID(),
        kind: "move",
        ticket: 2,
        status: "Done",
        version: 1,
      })
    ).status,
    400,
  );
});

test("provisioning accepts only health checks even with the collector key", async (t) => {
  const api = randomUUID();
  const origin = "http://127.0.0.1:" + (port + 3);
  const server = spawn("dotnet", ["bin/Debug/net11.0/Cerebro.dll"], {
    stdio: "inherit",
    env: {
      ...env,
      ASPNETCORE_ENVIRONMENT: "Production",
      ASPNETCORE_URLS: origin,
      Cerebro__ProvisioningOnly: "true",
      Cerebro__IngestionKey: api,
    },
  });
  t.after(() => server.kill());
  await until(() =>
    fetch(origin + "/health/ready").then(
      (r) => r.ok,
      () => false,
    ),
  );
  for (const path of [
    "/",
    "/api/config",
    "/api/v1/state",
    "/api/v1/events",
    "/live/negotiate",
  ]) {
    const r = await fetch(origin + path, {
      method:
        path.endsWith("events") || path.endsWith("negotiate") ? "POST" : "GET",
      headers: { Authorization: "Bearer " + api },
    });
    assert.equal(r.status, 503, path);
  }
});
