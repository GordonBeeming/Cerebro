import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { epochSeconds, openOutbox, stageHook } from "./outbox.mjs";
import { contextSize, tokenCount, validStarted } from "./inspect.mjs";
export const root = process.env.CEREBRO_HOME || join(homedir(), ".cerebro");
export function registration(agent, event, h) {
  const conversationId = h.conversationId ?? h.conversation_id;
  const session = h.session_id ?? h.sessionId ?? h.thread_id ?? conversationId;
  if (!session) throw Error("No session identifier");
  const source = process.env.CEREBRO_SOURCE === "Cloud" ? "Cloud" : "Local";
  return {
    key: randomUUID(),
    occurredAt: epochSeconds(),
    kind: "session",
    agent,
    session,
    source,
    conversationId,
    path: h.cwd ?? h.workspacePaths?.[0] ?? h.workspace_path ?? process.cwd(),
    event:
      agent === "Claude" && event === "SessionStart" && h.source === "compact"
        ? "Compact"
        : event,
    ended: event === "SessionEnd",
    model: typeof h.model === "string" ? h.model : h.model?.id,
    turnId: h.turn_id ?? h.turnId,
    parentId: h.parent_session_id ?? h.parentId,
    tokens: h.total_tokens ?? h.usage?.total_tokens ?? h.totalTokens,
    cacheReadTokens: tokenCount(h.cacheReadTokens),
    contextTokens: tokenCount(h.contextTokens),
    contextWindow: contextSize(h.contextWindow),
    started: validStarted(h.started),
    transcript: h.transcript_path,
  };
}
export function enqueue(data) {
  const db = openOutbox(root);
  try {
    stageHook(db, data);
  } finally {
    db.close();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const data = registration(
      process.argv[2],
      process.argv[3],
      JSON.parse(readFileSync(0, "utf8")),
    );
    if (data.source === "Cloud") {
      const { push } = await import("./push.mjs");
      await push(data);
    } else enqueue(data);
  } catch {
    process.exitCode = 1;
    console.error(
      "Cerebro registration failed. Check hook fields and connectivity.",
    );
  }
}
