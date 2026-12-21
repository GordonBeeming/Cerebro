import { root } from "./register.mjs";
import { productionOrigin, push, testOrigin } from "./push.mjs";
import { limits } from "./limits.mjs";
import { discoverCodexChildren, inspectComplete } from "./inspect.mjs";
import {
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  appendEvent,
  bindWorkspace,
  claimCollector,
  epochSeconds,
  makeSink,
  forwardOnlySink,
  openOutbox,
  replaySanitizer,
  stageHook,
  transaction,
} from "./outbox.mjs";
import { setTimeout as wait } from "node:timers/promises";
const replayOrigin = process.env.CEREBRO_TEST_URL
  ? testOrigin(process.env.CEREBRO_TEST_URL)
  : undefined;
const db = openOutbox(root);
process.on("exit", claimCollector(db));
const active = new Map();
let discoverAfter = 0;
function track(data) {
  const id = createHash("sha256")
    .update(JSON.stringify([data.agent, data.session, data.source]))
    .digest("hex");
  const old = active.get(id);
  return [
    id,
    {
      data: { ...old?.data, ...data },
      state: old?.state ?? {},
      last: Date.now(),
      sent: old?.sent,
      reported: old?.reported,
    },
  ];
}
const persist = db.prepare(`
  INSERT INTO active VALUES (?, ?)
  ON CONFLICT (id) DO UPDATE SET state = excluded.state
`);
function storedState({ data, last, sent, reported }) {
  return JSON.stringify({ data, last, sent, reported });
}
function readLegacy(file, check) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (!check(value)) throw Error("Invalid registration");
    return value;
  } catch (error) {
    if (error.code) throw error;
    renameSync(file, file + ".rejected");
    console.warn("Malformed registration");
  }
}
const isSession = (data) =>
  typeof data?.session === "string" &&
  !!data.session &&
  typeof data?.agent === "string" &&
  !!data.agent &&
  (data.key == null || (typeof data.key === "string" && !!data.key));
for (const f of readdirSync(root).filter((f) => f.endsWith(".active"))) {
  const file = join(root, f);
  const legacy = readLegacy(
    file,
    (row) => isSession(row?.data) && Number.isFinite(row.last),
  );
  if (!legacy) continue;
  const [id] = track(legacy.data);
  db.prepare("INSERT OR IGNORE INTO active VALUES (?, ?)").run(
    id,
    storedState(legacy),
  );
  unlinkSync(file);
}
for (const { id, state } of db.prepare("SELECT * FROM active").all()) {
  active.set(id, { ...JSON.parse(state), state: {} });
}
function sample(row) {
  try {
    return inspectComplete(row.data, row.state);
  } catch (error) {
    if (!row.warned)
      console.warn(
        "Session inspection unavailable",
        row.data.agent,
        error.code ?? error.name,
      );
    row.warned = true;
    return { ...row.data };
  }
}
const metadata = ({
  model,
  parentId,
  ended,
  started,
  cacheReadTokens,
  contextTokens,
  contextWindow,
}) => ({
  cacheReadTokens,
  contextTokens,
  contextWindow,
  model,
  parentId,
  ended,
  started,
});

function scan() {
  for (const f of readdirSync(root)
    .filter((f) => f.endsWith(".event"))
    .sort()
    .slice(0, 100)) {
    const file = join(root, f);
    const data = readLegacy(file, isSession);
    if (!data) continue;
    stageHook(db, {
      ...data,
      key: data.key ?? createHash("sha256").update(f).digest("hex"),
      occurredAt: data.occurredAt ?? epochSeconds(statSync(file).mtimeMs),
    });
    unlinkSync(file);
  }
  for (const hook of db
    .prepare("SELECT * FROM ingress ORDER BY seq LIMIT 100")
    .all()) {
    let data;
    try {
      data = JSON.parse(hook.payload);
    } catch {
      data = null;
    }
    if (!isSession(data)) {
      transaction(db, () => {
        db.prepare(
          "INSERT OR IGNORE INTO rejected VALUES ('ingress',?,400)",
        ).run(hook.seq);
        db.prepare("DELETE FROM ingress WHERE seq=?").run(hook.seq);
      });
      continue;
    }
    if (db.prepare("SELECT 1 FROM events WHERE id=?").get(hook.id)) {
      db.prepare("DELETE FROM ingress WHERE seq=?").run(hook.seq);
      continue;
    }
    const [id, row] = track(data);
    const report = sample(row);
    // The summary belongs to its hook event and must not be repeated by usage polls.
    delete row.data.summary;
    row.sent = report.tokens;
    row.reported = metadata(report);
    transaction(db, () => {
      appendEvent(db, report);
      persist.run(id, storedState(row));
      db.prepare("DELETE FROM ingress WHERE seq = ?").run(hook.seq);
    });
    active.set(id, row);
  }
  if (db.prepare("SELECT 1 FROM ingress LIMIT 1").get()) return;
  const now = Date.now();
  if (now >= discoverAfter) {
    discoverAfter = now + 5000;
    const parents = new Map();
    const known = new Set();
    for (const { data, last, reported } of active.values()) {
      if (data.agent !== "Codex" || now - last > 86400000) continue;
      known.add(data.session);
      if (!data.ended && !reported?.ended) parents.set(data.session, data);
    }
    for (const child of discoverCodexChildren(parents, undefined, now, known)) {
      if (!known.has(child.session)) {
        const [id, row] = track(child);
        active.set(id, row);
        known.add(child.session);
      }
    }
  }
  for (const [id, row] of active) {
    if (Date.now() - row.last > 86400000) {
      db.prepare("DELETE FROM active WHERE id = ?").run(id);
      active.delete(id);
      continue;
    }
    if (row.data.ended) continue;
    const report = sample(row);
    const current = metadata(report);
    if (row.data.discovered && current.ended === undefined) continue;
    const metadataChanged = Object.entries(current).some(
      ([key, value]) => value !== undefined && value !== row.reported?.[key],
    );
    if (
      metadataChanged ||
      (report.tokens != null && report.tokens > (row.sent ?? 0))
    ) {
      let event = "Usage";
      if (row.data.discovered && current.ended !== row.reported?.ended)
        event = current.ended ? "SessionEnd" : "SessionStart";
      const next = { ...row, reported: current };
      if (report.tokens != null)
        next.sent = Math.max(row.sent ?? 0, report.tokens);
      transaction(db, () => {
        appendEvent(db, {
          ...report,
          tokens: next.sent,
          key: randomUUID(),
          occurredAt: epochSeconds(),
          event,
        });
        persist.run(id, storedState(next));
      });
      active.set(id, next);
    }
  }
}
async function quotas() {
  for (const agent of ["Claude", "Codex", "Grok"]) {
    try {
      const values = await limits(agent);
      if (!values.length) throw Error("No limits");
      appendEvent(db, { kind: "quota", agent, limits: values });
    } catch (error) {
      console.warn(agent, "quota unavailable", error.code ?? error.name);
    }
  }
}
async function deliver(send) {
  while (true) {
    try {
      if (await send()) continue;
    } catch (error) {
      console.warn("Outbox delivery error", error.code ?? error.name);
    }
    await wait(1000);
  }
}
const destination = new URL(productionOrigin()).origin;
const hosted = !["localhost", "127.0.0.1", "[::1]"].includes(
  new URL(destination).hostname,
);
const sink = hosted ? forwardOnlySink : makeSink;
const sinkName = "destination:" + destination;
const send = sink(db, sinkName, push);
async function startDelivery() {
  if (hosted) {
    if (!destination.startsWith("https://") || !process.env.CEREBRO_API_KEY)
      throw Error("HTTPS and a Local reporting key are required");
    while (true) {
      try {
        const response = await fetch(destination + "/api/v1/collector", {
          headers: { Authorization: "Bearer " + process.env.CEREBRO_API_KEY },
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw Error("Registration failed");
        bindWorkspace(db, sinkName, await response.json());
        console.log("Registered Local collector with Cerebro");
        break;
      } catch (error) {
        if (
          error.message === "Outbox belongs to another account" ||
          error.message === "Expected a Local reporting key"
        ) {
          console.error(
            error.message +
              ". Delivery stopped. Correct the key or queue and restart the collector.",
          );
          return;
        }
        console.warn(
          "Collector registration pending. Check connectivity and the Local key.",
        );
        await wait(30000);
      }
    }
  }
  await deliver(send);
}
void startDelivery();
if (replayOrigin) {
  const sanitize = replaySanitizer(db);
  const key = process.env.CEREBRO_TEST_API_KEY ?? null;
  void deliver(
    makeSink(
      db,
      "replay:" + replayOrigin,
      (data) =>
        ["session", "quota"].includes(data.kind) &&
        push(sanitize(data), { origin: replayOrigin, key }),
    ),
  );
}
console.log("Cerebro collector ready");
if (!process.env.CEREBRO_SKIP_QUOTAS)
  void (async () => {
    while (true) {
      await quotas();
      await wait(60000);
    }
  })();
let delay = 1000;
while (true) {
  try {
    scan();
    delay = 1000;
  } catch (e) {
    console.warn("Collector retry", e.status ?? e.code ?? e.name);
    delay = Math.min(30000, delay * 2);
  }
  await wait(delay);
}
