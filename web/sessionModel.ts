import type { Session, State } from "./data";
import { impulses } from "./activity.ts";
import { perSecond } from "./playback.ts";
export const identity = (s: Pick<Session, "agent" | "source" | "session">) =>
  JSON.stringify([s.agent, s.source, s.session]);

export function signature(session: Session) {
  const model = session.model?.toLowerCase() ?? "";
  if (model.includes("astra")) return { shape: "astra", hue: 189 };
  if (/\bsol\b/.test(model)) return { shape: "sol", hue: 37 };
  if (model.includes("terra")) return { shape: "terra", hue: 153 };
  if (model.includes("luna")) return { shape: "luna", hue: 280 };
  if (session.agent === "Claude") return { shape: "spiral", hue: 16 };
  if (session.agent === "Antigravity") return { shape: "prism", hue: 263 };
  if (session.agent === "Grok") return { shape: "vortex", hue: 322 };
  return { shape: "pulsar", hue: 218 };
}
export type Channel = {
  s: Session;
  rows: State["recent"];
  summary?: string;
  issues: { id: number; stage: string; title?: string; status?: string }[];
};
export function describe(channels: Channel[]) {
  const byId = new Map(channels.map(({ s }) => [identity(s), identity(s)]));
  for (const { s } of channels) {
    if (s.conversationId) {
      const alias = identity({ ...s, session: s.conversationId });
      if (!byId.has(alias)) byId.set(alias, identity(s));
    }
  }
  const sessions = channels.map(({ s, rows, issues, summary }) => {
    const id = identity(s);
    const parent = s.parentId
      ? byId.get(identity({ ...s, session: s.parentId }))
      : undefined;
    const seed =
      Array.from(id).reduce(
        (h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619),
        2166136261,
      ) >>> 0;
    const { shape, hue } = signature(s);
    return {
      id,
      s,
      parent: parent === id ? undefined : parent,
      seed,
      issues,
      summary,
      tier: sizeTier(s),
      provider: providerHue[s.agent] ?? 210,
      shape,
      hue: hue + (seed % 13) - 6,
      samples: rows,
      rows: rows.flatMap((r) =>
        r.fresh == null ? [] : [{ ...r, tokens: r.fresh }],
      ),
      rate: perSecond([s.agent], rows)[0],
    };
  });
  return sessions.sort((a, b) => a.id.localeCompare(b.id));
}
export function telemetry(
  item: ReturnType<typeof describe>[number],
  playhead: number,
) {
  const burn = item.rate(playhead);
  const energy = item.s.attention ? 0 : Math.sqrt(burn / (burn + 50));
  const events = item.s.attention ? [] : impulses(item.rows, playhead);
  return { burn, energy, events };
}

// These are lifetime reported tokens, not context occupancy. A compacted
// conversation may have low occupancy despite a large running total.
export const tiers = [0, 10000, 50000, 250000, 1000000, 5000000, 20000000];
export function sizeTier(s: Session) {
  if (!s.measured) return 0;
  return tiers.filter((threshold) => s.tokens >= threshold).length;
}
export const providerHue: Record<string, number> = {
  Codex: 189,
  Claude: 22,
  Antigravity: 270,
  Grok: 320,
};
export const stageColor: Record<string, string> = {
  New: "#a4bbda",
  Building: "#46ecff",
  Merging: "#cc91ff",
  Done: "#76ffac",
};
export function durationText(seconds: number) {
  const n = Math.max(0, Math.floor(seconds));
  if (n < 60) return n + "s";
  const mins = Math.floor(n / 60);
  if (mins < 60) return mins + "m";
  return (
    Math.floor(mins / 60) + "h " + String(mins % 60).padStart(2, "0") + "m"
  );
}

export function elapsedDial(elapsed: number) {
  const seconds = Math.max(0, elapsed);
  return {
    fullHours: Math.floor(seconds / 3600),
    minutes: (seconds % 3600) / 3600,
    sweep: (seconds % 60) / 60,
  };
}

export function windowShare(s: Session) {
  return s.contextWindow && s.contextTokens != null
    ? s.contextTokens / s.contextWindow
    : null;
}

export function recentWork(
  rows: { second: number; tokens: number }[],
  playhead: number,
) {
  return rows.filter(
    (r) => r.tokens > 0 && r.second <= playhead && playhead - r.second < 60,
  );
}

// Tickets outside active delivery still have a trail, but do not add a beat.
export function ticketPulse(issues: { stage: string }[]) {
  const count = issues.filter(
    (i) => i.stage === "Building" || i.stage === "Merging",
  ).length;
  return { count, hz: Math.min(1 / 1.5, Math.sqrt(count) / 4) };
}

// A detail readout is the session's own trailing interval at wall time.
// Do not use the chart's replay cursor, ticket buckets or sibling sessions.
export function sessionRate(
  s: Session,
  rows: State["recent"],
  now: number,
  field: "fresh" | "cache" = "fresh",
) {
  if (s.ended || !s.measured || s.cacheReadTokens == null) return null;
  const end = Math.floor(now);
  let total = 0;
  for (const row of rows) {
    if (
      row.agent !== s.agent ||
      row.source !== s.source ||
      row.session !== s.session ||
      row.second <= end - 30 ||
      row.second > end
    )
      continue;
    const amount = row[field];
    if (amount == null) return null;
    total += amount;
  }
  return total / 30;
}

const turn = 2 * Math.PI;

// All layers follow one slowly travelling deformation. Only radius changes:
// angles still encode elapsed time and context fraction without distortion.
export function orbitDrift(
  angle: number,
  elapsed: number,
  seed: number,
  layer = 0,
) {
  const phase = (turn * (seed % 997)) / 997;
  return (
    0.012 * Math.sin(2 * angle + phase + elapsed * 0.58) +
    0.007 * Math.cos(3 * angle - phase - elapsed * 0.37) +
    0.006 * Math.sin(4 * angle + elapsed * 0.76 + layer * 1.21 + phase)
  );
}
// Give each completed hour its own sector. The angular offset is smaller
// than the sector so old and new hour marks never pass one another.
export function hourTrail(
  elapsed: number,
  seed: number,
  index: number,
  tail = 0,
  motionTime = elapsed,
) {
  const count = Math.min(24, Math.floor(elapsed / 3600));
  const phase = ((seed % 997) / 997) * turn;
  const sinceHour = elapsed - count * 3600;
  const mix = Math.min(1, sinceHour / 8);
  const n = count > 1 ? count - 1 + mix * mix * (3 - 2 * mix) : 1;
  const sector = turn / n;
  const orbit = phase - (elapsed * turn) / 60;
  const wobble = Math.min(0.19, sector * 0.09) * Math.sin(orbit * 2 + phase);
  const angle = orbit + sector * index + (index % 2 ? 1 : -1) * wobble + tail;
  const radius =
    1.093 +
    orbitDrift(angle, motionTime, seed, 2) +
    0.009 * Math.sin(angle * 5 + motionTime * 0.44 + index);
  return {
    angle,
    opacity:
      Math.min(1, (elapsed - (index + 1) * 3600) / 3) *
      (0.66 + 0.32 * Math.cos(angle - phase)),
    radius,
    x: radius * Math.cos(angle),
    y: radius * Math.sin(angle),
  };
}

// Sample the head and its wake at successive instants on the very same
// path. The stable ticket phase changes pace and height without frame noise.
export function ticketOrbit(
  elapsed: number,
  seed: number,
  id: number,
  index: number,
  count: number,
  stage: string,
  energy: number,
  motionTime = elapsed,
) {
  const identity = (seed % 997) * 0.013 + id * 2.399963;
  const sector = turn / count;
  const beat =
    stage === "Merging"
      ? 3
      : stage === "Building"
        ? 5
        : stage === "New"
          ? 9
          : 12;
  const cycle = (elapsed * turn) / 60;
  const angle =
    cycle -
    Math.PI / 2 +
    sector * index +
    Math.min(0.088, sector * 0.075) * Math.sin(cycle * 3 + identity);
  const radius =
    1.16 +
    orbitDrift(angle, motionTime, seed, 3) +
    0.014 * Math.sin(cycle * 4 + identity) +
    0.006 * Math.cos(cycle * 7 - identity);
  const pulse =
    0.5 + 0.5 * Math.sin(phaseOffset(identity) + (turn * elapsed) / beat);
  const active = stage === "Building" || stage === "Merging";
  const alpha = active
    ? 0.45 + 0.3 * pulse + 0.25 * energy
    : 0.28 + 0.28 * pulse;
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
    angle,
    radius,
    alpha,
  };
}
function phaseOffset(id: number) {
  return id % turn;
}
