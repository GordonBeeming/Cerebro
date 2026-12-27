import { DatabaseSync } from "node:sqlite";
import { mkdirSync, openSync, closeSync } from "node:fs";
import { join } from "node:path";
import { createHmac, randomUUID } from "node:crypto";

export const epochSeconds = (milliseconds = Date.now()) =>
  Math.floor(milliseconds / 1000);

export function openOutbox(root) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = join(root, "outbox.sqlite");
  closeSync(openSync(file, "a", 0o600));
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS ingress (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS active (
      id TEXT PRIMARY KEY, state TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS collector_lease (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1), pid INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sinks (
      name TEXT PRIMARY KEY, cursor INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0, retry_after INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS destinations (
      name TEXT PRIMARY KEY, scope TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY, ticket INTEGER, status INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rejected (
      sink TEXT NOT NULL, seq INTEGER NOT NULL, status INTEGER NOT NULL,
      PRIMARY KEY (sink, seq)
    );
    CREATE TABLE IF NOT EXISTS replay_identity (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1), secret TEXT NOT NULL
    );
  `);
  return db;
}

export function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function claimCollector(db) {
  transaction(db, () => {
    const existing = db.prepare("SELECT pid FROM collector_lease").get();
    if (existing) {
      try {
        process.kill(existing.pid, 0);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
        db.prepare("DELETE FROM collector_lease").run();
      }
      if (db.prepare("SELECT pid FROM collector_lease").get())
        throw Error("A collector already owns this outbox");
    }
    db.prepare("INSERT INTO collector_lease VALUES (1, ?)").run(process.pid);
  });
  return () =>
    db.prepare("DELETE FROM collector_lease WHERE pid = ?").run(process.pid);
}

export function stageHook(db, data) {
  if (
    typeof data?.session !== "string" ||
    !data.session ||
    typeof data.agent !== "string" ||
    !data.agent ||
    (data.key != null && (typeof data.key !== "string" || !data.key))
  )
    throw Error("Invalid registration");
  const payload = {
    ...data,
    key: data.key ?? randomUUID(),
    occurredAt: data.occurredAt ?? epochSeconds(),
  };
  db.prepare(
    `
    INSERT INTO ingress (id, payload)
    SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM events WHERE id = ?)
    ON CONFLICT (id) DO NOTHING
  `,
  ).run(payload.key, JSON.stringify(payload), payload.key);
}

export function appendEvent(db, { transcript, ...data }) {
  const payload = {
    ...data,
    key: data.key ?? randomUUID(),
    occurredAt: data.occurredAt ?? epochSeconds(),
  };
  db.prepare("INSERT INTO events (id, payload) VALUES (?, ?)").run(
    payload.key,
    JSON.stringify(payload),
  );
}

// Key rotation is safe for the same workspace. A different workspace must
// start with its own queue so unsent reports cannot cross account boundaries.
export function bindWorkspace(db, name, identity) {
  if (identity?.source !== "Local" || !/^[0-9A-F]{64}$/.test(identity.scope))
    throw Error("Expected a Local reporting key");
  transaction(db, () => {
    db.prepare("INSERT OR IGNORE INTO destinations VALUES (?, ?)").run(
      name,
      identity.scope,
    );
    if (
      db.prepare("SELECT scope FROM destinations WHERE name = ?").get(name)
        .scope !== identity.scope
    )
      throw Error("Outbox belongs to another account");
  });
}

export function makeSink(db, name, send) {
  db.prepare("INSERT OR IGNORE INTO sinks (name) VALUES (?)").run(name);
  return async (now = Date.now()) => {
    const sink = db.prepare("SELECT * FROM sinks WHERE name = ?").get(name);
    if (sink.retry_after > now) return false;
    const event = db
      .prepare("SELECT * FROM events WHERE seq > ? ORDER BY seq LIMIT 1")
      .get(sink.cursor);
    if (!event) return false;
    let rejection, response, data;
    try {
      data = JSON.parse(event.payload);
      response = await send(data);
    } catch (error) {
      if (!data && error instanceof SyntaxError) error.status = 400;
      if (![400, 403, 409, 413, 422].includes(error.status)) {
        const attempts = sink.attempts + 1;
        const delay = Math.min(
          300000,
          Math.max(
            error.retryAfter || 0,
            1000 * 2 ** Math.min(attempts - 1, 9),
          ),
        );
        db.prepare(
          "UPDATE sinks SET attempts = ?, retry_after = ? WHERE name = ?",
        ).run(attempts, Date.now() + delay, name);
        console.warn(
          "Event delivery retry",
          name,
          error.status ?? error.code ?? error.name,
        );
        return false;
      }
      rejection = error.status;
      console.warn("Event rejected", name, rejection);
    }
    transaction(db, () => {
      if (
        name.startsWith("destination:") &&
        ["create", "move", "link"].includes(data?.kind)
      )
        db.prepare("INSERT OR REPLACE INTO receipts VALUES (?,?,?)").run(
          event.id,
          response?.id ?? null,
          rejection ?? 200,
        );
      if (rejection)
        db.prepare("INSERT INTO rejected VALUES (?, ?, ?)").run(
          name,
          event.seq,
          rejection,
        );
      db.prepare(
        "UPDATE sinks SET cursor = ?, attempts = 0, retry_after = 0 WHERE name = ?",
      ).run(event.seq, name);
    });
    return true;
  };
}

export function replaySanitizer(db) {
  db.prepare("INSERT OR IGNORE INTO replay_identity VALUES (1, ?)").run(
    randomUUID(),
  );
  const { secret } = db.prepare("SELECT secret FROM replay_identity").get();
  const alias = (scope, value) =>
    value == null
      ? undefined
      : createHmac("sha256", secret)
          .update(JSON.stringify([scope, value]))
          .digest("hex")
          .slice(0, 24);
  const number = (value) => (Number.isFinite(value) ? value : undefined);
  const knownAgents = ["Claude", "Codex", "Antigravity", "Grok"];
  const knownEvents = [
    "SessionStart",
    "Metadata",
    "Compact",
    "SessionEnd",
    "UserPromptSubmit",
    "PermissionRequest",
    "PreInvocation",
    "PostToolUse",
    "Stop",
    "Usage",
    "WaitingOnYou",
    "Blocked",
    "WaitingOnOthers",
    "ReadyToMerge",
    "Resumed",
    "Resume",
  ];
  return (data) => {
    const key = alias("key", data.key);
    const agent = knownAgents.includes(data.agent) ? data.agent : undefined;
    if (data.kind === "quota") {
      return {
        kind: "quota",
        key,
        agent,
        occurredAt: number(data.occurredAt),
        limits: data.limits.map(({ name, used, reset }) => ({
          name: alias("limit", name),
          used: number(used),
          reset: number(reset),
        })),
      };
    }
    return {
      kind: "session",
      key,
      agent,
      occurredAt: number(data.occurredAt),
      source: data.source === "Cloud" ? "Cloud" : "Local",
      path: "/replay/" + alias("path", data.path),
      session: alias("session", data.session),
      parentId: alias("session", data.parentId),
      conversationId: alias("conversation", data.conversationId),
      turnId: alias("turn", data.turnId),
      model: alias("model", data.model),
      branch: alias("branch", data.branch),
      event: knownEvents.includes(data.event) ? data.event : undefined,
      started: number(data.started),
      runStarted: number(data.runStarted),
      baseline: data.baseline === true,
      ended: typeof data.ended === "boolean" ? data.ended : undefined,
      tokens: number(data.tokens),
      cacheReadTokens: number(data.cacheReadTokens),
      contextTokens: number(data.contextTokens),
      contextWindow: number(data.contextWindow),
      history:
        data.history &&
        Object.fromEntries(
          Object.entries(data.history).filter(
            ([minute, count]) =>
              /^\d{1,12}$/.test(minute) && Number.isSafeInteger(count),
          ),
        ),
    };
  };
}

// Start a new destination at the current outbox cursor. Keep the boundary
// separate from the moving delivery cursor so restarts never discard retries.
export function forwardOnlySink(db, name, send) {
  const identity = ({ agent, source, session }) =>
    JSON.stringify([agent, source, session]);
  db.exec(`
    CREATE TABLE IF NOT EXISTS cutovers (
      sink TEXT PRIMARY KEY, boundary INTEGER NOT NULL, started INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS baselines (
      sink TEXT NOT NULL, session TEXT NOT NULL, tokens INTEGER NOT NULL,
      cached INTEGER, ticket INTEGER, PRIMARY KEY(sink, session)
    );
  `);
  const remember = db.prepare(
    "INSERT OR IGNORE INTO baselines VALUES (?,?,?,?,?)",
  );
  const lookup = db.prepare(
    "SELECT * FROM baselines WHERE sink=? AND session=?",
  );
  const start = transaction(db, () => {
    const previous = db
      .prepare("SELECT started FROM cutovers WHERE sink=?")
      .get(name);
    if (previous) return previous.started;
    db.prepare(
      "INSERT OR IGNORE INTO sinks(name,cursor) SELECT ?,coalesce(max(seq),0) FROM events",
    ).run(name);
    const { cursor } = db
      .prepare("SELECT cursor FROM sinks WHERE name=?")
      .get(name);
    const started =
      db
        .prepare(
          "SELECT json_extract(payload,'$.occurredAt') AS time FROM events WHERE seq=?",
        )
        .get(cursor)?.time ?? epochSeconds();
    db.prepare("INSERT INTO cutovers VALUES(?,?,?)").run(name, cursor, started);
    for (const { payload } of db
      .prepare(
        "SELECT payload FROM events WHERE seq<=? AND json_extract(payload,'$.kind')='session' ORDER BY seq DESC",
      )
      .iterate(cursor)) {
      const row = JSON.parse(payload);
      if (row.tokens != null)
        remember.run(
          name,
          identity(row),
          row.tokens,
          row.cacheReadTokens ?? null,
          row.ticket ?? null,
        );
    }
    return started;
  });
  return makeSink(db, name, async (data) => {
    if (data.occurredAt < start) return;
    if (data.kind !== "session") return send(data);
    const { history, usageSince, ...event } = data;
    const id = identity(data);
    let base = lookup.get(name, id);
    if (!base && (usageSince ?? data.started) < start && data.tokens != null) {
      remember.run(
        name,
        id,
        data.tokens,
        data.cacheReadTokens ?? null,
        data.ticket ?? null,
      );
      base = lookup.get(name, id);
    }
    if (base || data.started < start) {
      event.started = Math.max(start, data.started ?? start);
      if (data.ticket === base?.ticket) delete event.ticket;
      if (data.tokens != null && base) {
        event.tokens = Math.max(0, data.tokens - base.tokens);
        event.cacheReadTokens =
          data.cacheReadTokens == null || base.cached == null
            ? undefined
            : Math.max(
                0,
                Math.min(event.tokens, data.cacheReadTokens - base.cached),
              );
      }
    }
    return send(event);
  });
}
