import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import {
  appendEvent,
  bindWorkspace,
  claimCollector,
  makeSink,
  forwardOnlySink,
  openOutbox,
} from "../collector/outbox.mjs";
import { testOrigin } from "../collector/push.mjs";

function temporaryRoot(t) {
  const root = mkdtempSync(join(tmpdir(), "cerebro-outbox-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("persisted acknowledgements and independent retry schedules survive reopening the outbox", async (t) => {
  const root = temporaryRoot(t);
  let db = openOutbox(root);
  appendEvent(db, {
    kind: "quota",
    key: "quota-1",
    occurredAt: 100,
    agent: "Codex",
    limits: [],
  });
  const failed = [];
  const production = makeSink(db, "production", (data) => {
    failed.push(data);
    throw Object.assign(Error("Unavailable"), { status: 503 });
  });
  assert.equal(await production(), false);
  assert.equal(await production(), false);
  const replay = [];
  assert.equal(
    await makeSink(db, "replay", (data) => replay.push(data))(),
    true,
  );
  db.close();

  db = openOutbox(root);
  const retried = [];
  const reconnect = makeSink(db, "production", (data) => retried.push(data));
  assert.equal(await reconnect(), false);
  assert.equal(await reconnect(Date.now() + 5000), true);
  assert.deepEqual(retried, failed);
  assert.deepEqual(retried, replay);
  assert.equal(await reconnect(), false);
  assert.equal(await makeSink(db, "replay", assert.fail)(), false);
  db.close();
});

test("only one collector can claim an outbox", (t) => {
  const root = temporaryRoot(t);
  const first = openOutbox(root);
  const second = openOutbox(root);
  const release = claimCollector(first);
  assert.throws(() => claimCollector(second), /already owns/);
  release();
  claimCollector(second)();
  second.close();
  first.close();
});

test("replay targets only a separate loopback port", () => {
  assert.throws(() => testOrigin("https://example.com", "https://other.test"));
  assert.throws(() =>
    testOrigin("http://127.0.0.1:4000", "http://localhost:4000"),
  );
  assert.throws(() =>
    testOrigin("http://user@127.0.0.1:4001", "http://localhost:4000"),
  );
  assert.equal(
    testOrigin("http://127.0.0.1:4001", "http://localhost:4000"),
    "http://127.0.0.1:4001",
  );
});

async function endpoint(receive) {
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    response.writeHead(receive(JSON.parse(body), request.headers), {
      "Content-Type": "application/json",
    });
    response.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: "http://127.0.0.1:" + server.address().port };
}

async function until(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return;
    await wait(100);
  }
  assert.fail("Timed out waiting for collector");
}

test("hooks and legacy files survive a delivery outage and restart while local replay stays sanitized", async (t) => {
  const root = temporaryRoot(t);
  let online = false;
  const received = [];
  const replayed = [];
  const production = await endpoint((data, headers) => {
    received.push({ data, headers });
    return online ? 200 : 503;
  });
  const replay = await endpoint((data, headers) => {
    replayed.push({ data, headers });
    return 200;
  });
  t.after(() => production.server.close());
  t.after(() => replay.server.close());
  const env = {
    ...process.env,
    HOME: root,
    CEREBRO_HOME: root,
    CEREBRO_URL: production.url,
    CEREBRO_API_KEY: "production-only",
    CEREBRO_TEST_URL: replay.url,
    CEREBRO_TEST_API_KEY: "",
    CEREBRO_SOURCE: "Local",
    CEREBRO_SKIP_QUOTAS: "1",
  };
  const hook = JSON.stringify({
    session_id: "private-session",
    cwd: "/private/project",
  });
  execFileSync(
    process.execPath,
    ["collector/register.mjs", "Claude", "SessionEnd"],
    { input: hook, env },
  );
  writeFileSync(
    join(root, "legacy.event"),
    JSON.stringify({
      kind: "session",
      key: "legacy",
      session: "legacy-session",
      agent: "Claude",
      source: "Local",
      path: "/private/project",
      ended: true,
      event: "SessionEnd",
    }),
  );
  const launch = () =>
    spawn(process.execPath, ["collector/service.mjs"], {
      env,
      stdio: "ignore",
    });
  let worker = launch();
  t.after(() => worker.kill());
  await until(() => received.length >= 1 && replayed.length >= 2);
  assert.equal(received[0].headers.authorization, "Bearer production-only");
  assert.equal(replayed[0].headers.authorization, undefined);
  assert.equal(received[0].data.session, "private-session");
  assert.equal(Number.isSafeInteger(received[0].data.occurredAt), true);
  assert(!JSON.stringify(replayed).includes("private"));
  assert.equal(replayed[0].data.path, replayed[1].data.path);
  const exited = once(worker, "exit");
  worker.kill("SIGKILL");
  await exited;
  const before = received.length;
  online = true;
  worker = launch();
  await until(() => received.length >= before + 2);
  assert.deepEqual(received[before].data, received[0].data);
  assert.equal(received[before + 1].data.key, "legacy");
  assert.equal(replayed.length, 2);
  const restarted = once(worker, "exit");
  worker.kill();
  await restarted;
});

test("production sends only new usage and keeps the same baseline across restarts", async (t) => {
  const root = temporaryRoot(t);
  const data = {
    agent: "Codex",
    source: "Local",
    kind: "session",
    session: "running",
    ticket: 1,
    history: { 1: 100 },
    started: 10,
    occurredAt: 100,
    tokens: 100,
    cacheReadTokens: 80,
  };
  let db = openOutbox(root);
  appendEvent(db, data);
  const sent = [];
  let send = forwardOnlySink(db, "production", async (e) => sent.push(e));
  assert.equal(await send(), false);
  appendEvent(db, {
    ...data,
    occurredAt: 101,
    tokens: 135,
    cacheReadTokens: 90,
  });
  await send();
  assert.equal(sent[0].tokens, 35);
  assert.equal(sent[0].cacheReadTokens, 10);
  assert.equal(sent[0].started, 100);
  assert.equal(sent[0].ticket, undefined);
  assert.equal(sent[0].history, undefined);
  db.close();
  db = openOutbox(root);
  appendEvent(db, {
    ...data,
    occurredAt: 102,
    tokens: 155,
    cacheReadTokens: 99,
  });
  send = forwardOnlySink(db, "production", async (e) => sent.push(e));
  await send();
  assert.equal(sent[1].tokens, 55);
  appendEvent(db, { ...data, session: "new", started: 103, occurredAt: 103 });
  await send();
  assert.equal(sent[2].tokens, 100);
  assert.equal(sent.length, 3);
  db.close();
});

test("local outbox survives key rotation but rejects an account change or Cloud key", (t) => {
  const home = temporaryRoot(t);
  const local = { scope: "A".repeat(64), source: "Local", id: 1 };
  let db = openOutbox(home);
  bindWorkspace(db, "prod", local);
  db.close();
  db = openOutbox(home);
  bindWorkspace(db, "prod", { ...local, id: 2 });
  assert.throws(
    () => bindWorkspace(db, "prod", { ...local, scope: "B".repeat(64) }),
    /another account/,
  );
  assert.throws(
    () => bindWorkspace(db, "prod", { ...local, source: "Cloud" }),
    /Local reporting key/,
  );
  db.close();
});

test("a rejected ticket gets a receipt without blocking the next local ticket", async (t) => {
  const db = openOutbox(temporaryRoot(t));
  const send = makeSink(db, "destination:prod", async (row) => {
    if (row.key === "one") throw Object.assign(Error(), { status: 403 });
    return { id: 42 };
  });
  for (const key of ["one", "two"]) appendEvent(db, { key, kind: "create" });
  await send();
  await send();
  assert.deepEqual(
    db
      .prepare("SELECT status,ticket FROM receipts ORDER BY id")
      .all()
      .map((x) => [x.status, x.ticket]),
    [
      [403, null],
      [200, 42],
    ],
  );
  db.close();
});
