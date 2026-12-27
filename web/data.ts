import { apiFetch } from "./auth.ts";
export const stages = ["New", "Building", "Merging", "Done"];
export const agents = ["Claude", "Codex", "Antigravity", "Grok"];
export const colors = ["#c35426", "#0e7490", "#7650c3", "#34446b"];
export type Project = {
  path: string;
  workflow: string | null;
  version: number;
};
export type Ticket = {
  id: number;
  title: string;
  path: string;
  status: string;
  version: number;
};
export type Session = {
  studioPosition?: { x: number; y: number };
  summary?: string | null;
  path: string;
  started: number;
  runStarted?: number | null;
  conversationId: string | null;
  parentId: string | null;
  turnId: string | null;
  model: string | null;
  branch: string | null;
  event: string | null;
  attention: string | null;
  attentionSince: number | null;
  measured: number;
  cacheReadTokens?: number | null;
  contextTokens?: number | null;
  contextWindow?: number | null;
  ticket: number | null;
  agent: string;
  session: string;
  source: string;
  tokens: number;
  updated: number;
  ended: number;
};
export type State = {
  showCacheReads?: boolean;
  quotas: { agent: string; data: string; sampled: number }[];
  now: number;
  snapshotAtMs?: number;
  projects: Project[];
  tickets: Ticket[];
  sessions: Session[];
  links?: { agent: string; source: string; session: string; ticket: number }[];
  recent: {
    second: number;
    agent: string;
    session: string;
    source: string;
    tokens: number;
    fresh?: number | null;
    cache?: number | null;
  }[];
  samples: {
    model?: string | null;
    second: number;
    path: string;
    ticket: number | null;
    agent: string;
    tokens: number;
    fresh?: number | null;
    cache?: number | null;
  }[];
  usage: {
    path: string;
    ticket: number | null;
    minute: number;
    agent: string;
    tokens: number;
    fresh?: number | null;
  }[];
  events: { ticket: number; kind: string; detail: string; time: number }[];
};
export function ticketIds(state: State, session: Session): number[] {
  const ids = new Set<number>();
  if (session.ticket !== null) ids.add(session.ticket);
  for (const link of state.links ?? []) {
    if (
      link.agent === session.agent &&
      link.source === session.source &&
      link.session === session.session
    ) {
      ids.add(link.ticket);
    }
  }
  return [...ids];
}
export const nameOf = (path: string) =>
  path.split("/").pop() || "Account defaults";
export function sessionSummary(data: State, session: Session): string {
  if (session.summary?.trim()) return session.summary.trim();
  const ids = ticketIds(data, session);
  if (ids.length) {
    const titles = ids.slice(0, 2).map((id) => {
      const ticket = data.tickets.find((t) => t.id === id);
      if (!ticket) return `CB-${id}`;
      const stage = mapping(data, ticket.path)[ticket.status] ?? ticket.status;
      return `${ticket.title} (${stage})`;
    });
    if (ids.length > 2) titles.push(`+${ids.length - 2} more`);
    return titles.join(" · ");
  }
  return [session.path && nameOf(session.path), session.branch]
    .filter(Boolean)
    .join(" · ");
}
const compactFormat = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const timeFormat = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Brisbane",
  hour12: false,
  hour: "2-digit",
  minute: "2-digit",
});
export const compact = (n: number) => compactFormat.format(n);
export const clock = (seconds: number) =>
  timeFormat.format(Math.floor(seconds) * 1000);
export function mapping(data: State, path: string): Record<string, string> {
  const get = (p: string) => data.projects.find((x) => x.path === p)?.workflow;
  return JSON.parse(get(path) ?? get("") ?? "{}");
}
export async function send(body: object) {
  const r = await apiFetch("/api/v1/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => null))?.error ??
        "Check your inputs and retry.",
    );
}
