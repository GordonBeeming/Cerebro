import {
  epochSeconds,
  openOutbox,
  appendEvent,
  transaction,
} from "./outbox.mjs";
import { push } from "./push.mjs";
import { setTimeout as wait } from "node:timers/promises";
import { enqueue, root } from "./register.mjs";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { contextSize, tokenCount, validStarted } from "./inspect.mjs";
const raw = JSON.parse(readFileSync(0, "utf8"));
const {
  kind,
  agent,
  session,
  conversationId,
  turnId,
  model,
  branch,
  parentId,
  event,
  source,
  tokens,
  ended,
  ticket,
  title,
  summary,
  status,
  version,
} = raw;
const data = {
  kind,
  agent,
  session,
  conversationId,
  turnId,
  model,
  branch,
  parentId,
  event,
  source: process.env.CEREBRO_SOURCE ?? source ?? "Local",
  tokens,
  started: kind === "session" ? validStarted(raw.started) : undefined,
  cacheReadTokens:
    kind === "session" ? tokenCount(raw.cacheReadTokens) : undefined,
  contextTokens: kind === "session" ? tokenCount(raw.contextTokens) : undefined,
  contextWindow:
    kind === "session" ? contextSize(raw.contextWindow) : undefined,
  ended,
  ticket,
  title,
  summary,
  status,
  version,
  path: ["create", "session"].includes(kind)
    ? (raw.path ?? process.cwd())
    : undefined,
  key: raw.key ?? randomUUID(),
  occurredAt: Number.isSafeInteger(raw.occurredAt)
    ? raw.occurredAt
    : epochSeconds(),
};
if (kind === "session" && data.source === "Local") {
  enqueue(data);
  console.log("Queued for local collection");
} else if (
  data.source === "Local" &&
  ["create", "move", "link"].includes(kind)
) {
  if (kind === "create")
    data.repository = (await import("./project.mjs")).projectRoot(data.path);
  const db = openOutbox(root);
  try {
    transaction(db, () => {
      if (!db.prepare("SELECT 1 FROM events WHERE id=?").get(data.key))
        appendEvent(db, data);
    });
    const receipt = db.prepare("SELECT * FROM receipts WHERE id=?");
    let result;
    for (let i = 0; i < 60 && !(result = receipt.get(data.key)); i++)
      await wait(200);
    if (result?.status === 200)
      console.log(JSON.stringify({ id: result.ticket }));
    else if (result) throw Error("Cerebro HTTP " + result.status);
    else console.log(JSON.stringify({ queued: true, key: data.key }));
  } finally {
    db.close();
  }
} else {
  console.log(JSON.stringify(await push(data)));
}
