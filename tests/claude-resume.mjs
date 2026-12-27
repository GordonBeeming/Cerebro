import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  appendFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { openOutbox, stageHook, appendEvent } from "../collector/outbox.mjs";
import { once } from "node:events";

test("Claude usage floor survives 24h eviction, compaction and collector restarts", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "cerebro-resume-"));
  const folder = join(home, ".claude", "projects");
  mkdirSync(folder, { recursive: true });
  const transcript = join(folder, "session.jsonl");
  const db = openOutbox(home);
  const start = Math.floor(Date.now() / 1000) - 360;
  const data = {
    agent: "Claude",
    source: "Local",
    session: "session",
    kind: "session",
    path: home,
    transcript,
  };
  const line = (id, seconds) =>
    JSON.stringify({
      sessionId: "session",
      timestamp: new Date((start + seconds) * 1000).toISOString(),
      message: { id, usage: { input_tokens: 40, cache_read_input_tokens: 10 } },
    }) + "\n";
  const clock = join(home, "offset");
  writeFileSync(clock, "0");
  const fixture = join(home, "clock.mjs");
  writeFileSync(
    fixture,
    `import {readFileSync} from 'node:fs';const now=Date.now;Date.now=()=>now()+Number(readFileSync(process.env.OFFSET,'utf8'))`,
  );
  const launch = () =>
    spawn(process.execPath, ["--import", fixture, "collector/service.mjs"], {
      env: {
        ...process.env,
        HOME: home,
        CEREBRO_HOME: home,
        CEREBRO_SKIP_QUOTAS: "1",
        CEREBRO_URL: "http://127.0.0.1:1",
        OFFSET: clock,
        CEREBRO_TEST_URL: "",
      },
      stdio: "ignore",
    });
  let worker;
  async function stop() {
    if (worker && worker.exitCode === null && !worker.signalCode) {
      const closed = once(worker, "exit");
      worker.kill();
      await closed;
    }
  }
  t.after(async () => {
    await stop();
    db.close();
    rmSync(home, { recursive: true, force: true });
  });
  async function until(probe) {
    for (let i = 0; i < 100; i++) {
      const row = probe();
      if (row) return row;
      await wait(50);
    }
    assert.fail("collector timed out");
  }
  const hook = async (event, seconds) => {
    const key = "hook" + seconds;
    stageHook(db, { ...data, key, event, occurredAt: start + seconds });
    return JSON.parse(
      (
        await until(() =>
          db.prepare("select payload from events where id=?").get(key),
        )
      ).payload,
    );
  };
  writeFileSync(transcript, line("prior", -50) + line("a", 1));
  worker = launch();
  const a = await hook("SessionStart", 0);
  assert.equal(a.tokens, 50);
  writeFileSync(clock, "90000000");
  await until(() => db.prepare("select count(*) n from active").get().n === 0);
  writeFileSync(clock, "0");
  appendFileSync(transcript, line("b", 50));
  const b = await hook("SessionStart", 49);
  assert.equal(b.runStarted, start + 49);
  assert.equal(b.usageSince, start);
  assert.equal(b.tokens, 100);
  await stop();
  worker = launch();
  const c = await hook("Compact", 70);
  assert.equal(c.runStarted, start + 49);
  assert.equal(c.tokens, 100);
  await stop();
  db.prepare("delete from active").run();
  db.prepare("delete from events").run();
  appendEvent(db, { ...data, event: "SessionStart", occurredAt: start });
  appendEvent(db, { ...data, event: "SessionStart", occurredAt: start + 49 });
  worker = launch();
  const d = await hook("PostToolUse", 90);
  assert.equal(d.runStarted, start + 49);
  assert.equal(d.tokens, 100);
  assert.equal(d.baseline, undefined);
  await stop();
  // The old alternate-account collector missed all usage. Some new calls
  // arrived during downtime, and the transcript is only present on resume.
  const altDir = join(home, ".claude-accounts", "secondary", "projects");
  mkdirSync(altDir, { recursive: true });
  const late = join(altDir, "session.jsonl");
  db.prepare("delete from active").run();
  db.prepare("delete from events").run();
  appendEvent(db, {
    ...data,
    transcript: late,
    event: "SessionStart",
    occurredAt: start,
  });
  db.prepare(
    "UPDATE collector_upgrades SET at_ms=? WHERE name='claude-accounts'",
  ).run((start + 20) * 1000);
  worker = launch();
  data.transcript = late;
  const missing = await hook("UserPromptSubmit", 30);
  assert.equal(missing.tokens, undefined);
  await stop();
  writeFileSync(late, line("old", 5) + line("new", 60));
  stageHook(db, {
    ...data,
    event: "PostToolUse",
    key: "after",
    occurredAt: start + 80,
  });
  worker = launch();
  const after = JSON.parse(
    (
      await until(() =>
        db.prepare("SELECT payload FROM events WHERE id='after'").get(),
      )
    ).payload,
  );
  const base = db
    .prepare(
      "select payload from events where json_extract(payload,'$.baseline')=1",
    )
    .all();
  assert.equal(base.length, 1);
  assert.equal(JSON.parse(base[0].payload).tokens, 50);
  assert.equal(after.tokens, 100);
  assert.equal(after.baseline, undefined);
});
