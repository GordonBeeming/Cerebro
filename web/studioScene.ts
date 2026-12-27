import { agents, stages, type State } from "./data.ts";

export const epoch = 1800000000;
export const models: Record<string, string[]> = {
  Codex: ["gpt-6.2-sol", "gpt-6.3-astra", "gpt-6-luna", "gpt-6.1-sol"],
  Claude: [
    "claude-fable-5-2",
    "claude-opus-5-6",
    "claude-sonnet-5-6",
    "claude-haiku-5-5",
  ],
  Antigravity: ["Gemini Neon", "Gemini Carbon"],
  Grok: ["grok-4.7"],
};
export const attention = [
  "",
  "Waiting on you",
  "Waiting on others",
  "Blocked",
  "Ready to merge",
];
export const limit = 32;
export type Body = {
  id: number;
  parent: number | null;
  seed: string;
  agent: string;
  model: string;
  source: string;
  age: number;
  since: number;
  alert: string;
  tokens: number;
  cache: number;
  window: number;
  context: number;
  rate: number;
  reads: number;
  interval: number;
  variation: number;
  measured: boolean;
  ended: boolean;
  x: number;
  y: number;
  manual: boolean;
  title: string;
  project: string;
  branch: string;
  issues: { title: string; stage: string }[];
};
export type Scene = {
  bodies: Body[];
  chart: boolean;
  cache: boolean;
  frame: number;
};

export function body(id: number, parent: Body | null = null): Body {
  const model = parent?.model ?? models.Codex[0];
  return {
    id,
    parent: parent?.id ?? null,
    seed: "session-" + id,
    agent: parent?.agent ?? "Codex",
    model,
    source: parent?.source ?? "Local",
    age: parent ? 7200 : 54000,
    since: 0,
    alert: "",
    tokens: parent ? 2200000 : 25000000,
    cache: parent ? 1250000 : 15000000,
    context: parent ? 96000 : 300000,
    window: 500000,
    rate: parent ? 110 : 320,
    reads: parent ? 380 : 850,
    interval: parent ? 6 : 8,
    variation: 65,
    measured: true,
    ended: false,
    x: 50,
    y: 50,
    manual: false,
    title: parent ? "Review changes" : "Build the dashboard",
    project: parent?.project ?? "Cerebro",
    branch: "main",
    issues: [
      { title: "Session tracking", stage: parent ? "Merging" : "Building" },
    ],
  };
}

export function initialScene(): Scene {
  const main = body(1);
  return {
    chart: true,
    cache: false,
    frame: 0,
    bodies: [
      main,
      {
        ...body(2),
        age: 3900,
        title: "Check usage",
        rate: 55,
        context: 90000,
        interval: 14,
        tokens: 980000,
        cache: 500000,
      },
      body(3, main),
      {
        ...body(4, main),
        age: 33,
        model: "gpt-6-luna",
        title: "Inspect files",
        tokens: 12500,
        cache: 3800,
      },
    ],
  };
}

function bounded(n: unknown, max: number, fallback = 0) {
  return typeof n === "number" && Number.isFinite(n)
    ? Math.min(max, Math.max(0, n))
    : fallback;
}
function text(value: unknown) {
  return typeof value === "string" ? value.slice(0, 120) : "";
}

export function loadScene(json: string): Scene {
  const raw = JSON.parse(json);
  if (!raw || !Array.isArray(raw.bodies) || raw.bodies.length > limit)
    throw Error("Invalid scene");
  const bodies: Body[] = raw.bodies.map((b: Body) => {
    if (
      !b ||
      !Number.isSafeInteger(b.id) ||
      b.id < 1 ||
      b.id > 1e8 ||
      !Array.isArray(b.issues) ||
      !agents.includes(b.agent)
    )
      throw Error("Invalid session");
    const tokens = bounded(b.tokens, 1e11);
    const window = bounded(b.window, 1e7);
    return {
      id: b.id,
      parent: b.parent,
      seed: text(b.seed),
      agent: b.agent,
      model: text(b.model),
      source: b.source === "Cloud" ? "Cloud" : "Local",
      age: bounded(b.age, 1e7),
      since: bounded(b.since, 3600),
      alert: attention.includes(b.alert) ? b.alert : "",
      tokens,
      cache: bounded(b.cache, tokens),
      window,
      context: bounded(b.context, window),
      rate: bounded(b.rate, 1e6),
      reads: bounded(b.reads, 1e6),
      interval: Math.max(1, Math.round(bounded(b.interval, 60))),
      variation: bounded(b.variation, 100),
      measured: !!b.measured,
      ended: !!b.ended,
      x: bounded(b.x, 100),
      y: bounded(b.y, 100),
      manual: !!b.manual,
      title: text(b.title),
      project: text(b.project),
      branch: text(b.branch),
      issues: b.issues
        .slice(0, 32)
        .map((i) => ({
          title: text(i.title),
          stage: stages.includes(i.stage) ? i.stage : "New",
        })),
    };
  });
  if (new Set(bodies.map((b) => b.id)).size !== bodies.length)
    throw Error("Duplicate session");
  for (const b of bodies)
    if (
      b.parent !== null &&
      !bodies.some(
        (p) =>
          p.id === b.parent &&
          p.parent === null &&
          p.agent === b.agent &&
          p.source === b.source,
      )
    )
      throw Error("Invalid parent");
  return {
    bodies,
    chart: !!raw.chart,
    cache: !!raw.cache,
    frame: bounded(raw.frame, 3600),
  };
}
export const sessionId = (b: Body) => b.id + "-" + b.seed;

// The fixture contains the same inputs as a dashboard snapshot. No editor
// values, prompts or session records are ever sent through a reporting API.
export function snapshot(scene: Scene, elapsed: number): State {
  const now = epoch + elapsed;
  const state: State = {
    now,
    snapshotAtMs: now * 1000,
    projects: [],
    links: [],
    events: [],
    usage: [],
    recent: [],
    tickets: [],
    quotas: [],
    samples: [],
    sessions: [],
    showCacheReads: scene.cache,
  };
  for (const b of scene.bodies) {
    const path = "/" + b.project,
      session = sessionId(b);
    const parent = scene.bodies.find((p) => p.id === b.parent);
    const identity = { agent: b.agent, source: b.source, session };
    const started = epoch - b.age;
    const tick = Math.floor(elapsed / b.interval) * b.interval;
    const updated =
      epoch + (b.ended || b.alert || b.since ? 0 : tick) - b.since;
    const ticket = b.issues.length ? b.id * 100 + 1 : null;
    b.issues.forEach((issue, i) => {
      const id = b.id * 100 + i + 1;
      state.tickets.push({
        id,
        title: issue.title,
        path,
        status: issue.stage,
        version: 1,
      });
      state.links?.push({ ...identity, ticket: id });
    });
    state.sessions.push({
      ...identity,
      model: b.model,
      path,
      branch: b.branch,
      summary: b.title,
      started,
      runStarted: started,
      updated,
      ended: Number(b.ended),
      parentId: parent ? sessionId(parent) : null,
      ticket,
      conversationId: session,
      turnId: null,
      event: "Usage",
      attention: b.alert || null,
      attentionSince: b.alert ? updated : null,
      measured: Number(b.measured),
      tokens: b.tokens,
      cacheReadTokens: b.measured ? b.cache : null,
      contextWindow: b.window || null,
      contextTokens: b.window ? b.context : null,
      ...(b.manual ? { studioPosition: { x: b.x / 100, y: b.y / 100 } } : {}),
    });
    if (!b.measured) continue;
    const phase =
      [...b.seed].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0) % 1000;
    for (
      let second = updated;
      second >= Math.max(started, now - 1000);
      second -= b.interval
    ) {
      const a = second - epoch;
      const amplitude =
        1 +
        (b.variation / 100) *
          (0.68 * Math.sin(a * 0.109 + phase) +
            0.32 * Math.sin(a * 0.043 + phase * 0.4));
      const fresh = Math.round(b.rate * b.interval * amplitude),
        cache = Math.round(b.reads * b.interval * amplitude);
      if (!fresh && !cache) continue;
      const sample = {
        second,
        agent: b.agent,
        tokens: fresh + cache,
        fresh,
        cache,
      };
      state.samples.push({ ...sample, path, ticket, model: b.model });
      if (second >= now - 95) state.recent.push({ ...sample, ...identity });
    }
  }
  return state;
}
