import test from "node:test";
import assert from "node:assert/strict";
import { progress, updateLife, opacity } from "../web/presence.ts";
import {
  telemetry,
  describe,
  signature,
  sizeTier,
  tiers,
} from "../web/sessionModel.ts";
test("a short task fades its ring without ever changing the layout", () => {
  const child = updateLife(undefined, 0, true, true, 0);
  assert.equal(opacity(child, 0), 0);
  assert.equal(opacity(child, 1.5), 0.5);
  assert.equal(progress(child, 59.9), 0);
  const exiting = updateLife(child, 59.9, false, true, 0);
  assert.equal(progress(exiting, 61), 0);
  assert.equal(opacity(exiting, 61.9), 0.5);
  assert.equal(updateLife(exiting, 64, false, true, 0), undefined);
});
test("maturation takes seven seconds after the first minute and exits can reverse", () => {
  const child = updateLife(undefined, 0, true, true, 0);
  assert.equal(progress(child, 60), 0);
  assert.equal(progress(child, 63.5), 0.5);
  assert.equal(progress(child, 67), 1);
  const exiting = updateLife(child, 68, false, true, 0);
  const resumed = updateLife(exiting, 69, true, true, 0);
  assert.equal(opacity(resumed, 69), opacity(exiting, 69));
  assert.equal(opacity(resumed, 72), 1);
});
test("no parent is hidden, including a subagent whose parent is out of scope", () => {
  const parent = updateLife(undefined, 0, true, false, 0);
  assert.equal(parent.separateAt, 0);
  assert.equal(opacity(parent, 4), 1);
});
test("lifetime tiers, provider, model and child identity are independent data", () => {
  const s = {
    session: "a",
    agent: "Codex",
    source: "Local",
    model: "gpt-6.3-astra",
    measured: 1,
  };
  assert.equal(signature(s).shape, "astra");
  assert.equal(signature({ ...s, model: "gpt-6.2-sol" }).shape, "sol");
  assert.deepEqual(
    tiers.map((tokens) => sizeTier({ ...s, tokens })),
    [1, 2, 3, 4, 5, 6, 7],
  );
  assert.equal(sizeTier({ ...s, measured: 0 }), 0);
  const [parent, child] = describe([
    { s, rows: [], issues: [] },
    {
      s: { ...s, session: "b", parentId: "a" },
      rows: [{ second: 100, tokens: 150000, fresh: 1500, agent: "Codex" }],
      issues: [],
    },
  ]);
  assert.equal(child.parent, parent.id);
  assert.equal(telemetry(parent, 100).energy, 0);
  assert.equal(telemetry(child, 100).energy, Math.sqrt(0.5));
  assert.equal(telemetry(child, 100).events.length, 1);
});

test("completed hours travel once a minute independently of the minute arc", async () => {
  const { elapsedDial } = await import("../web/sessionModel.ts");
  const age = 2 * 3600 + 15 * 60;
  const dial = elapsedDial(age);
  assert.equal(dial.minutes, 0.25);
  assert.equal(dial.fullHours, 2);
  assert.equal(elapsedDial(3599).fullHours, 0);
  assert.equal(elapsedDial(3600).fullHours, 1);
  assert.equal(elapsedDial(age + 15).sweep, 0.25);
  assert.equal(elapsedDial(age + 60).sweep, dial.sweep);
  assert.equal(elapsedDial(age + 43200).fullHours, 14);
});
test("recent activity and context estimate have independent denominators", async () => {
  const { recentWork, windowShare } = await import("../web/sessionModel.ts");
  const sample = { second: 100, tokens: 3868 };
  assert.deepEqual(recentWork([sample], 99), []);
  assert.deepEqual(recentWork([sample], 115), [sample]);
  assert.deepEqual(recentWork([sample], 159), [sample]);
  assert.deepEqual(recentWork([sample], 160), []);
  assert.equal(
    windowShare({
      contextTokens: 405478,
      contextWindow: 828400,
      tokens: 68999278,
    }),
    405478 / 828400,
  );
  assert.equal(windowShare({ tokens: 68999278 }), null);
});
test("quiet sessions retire after a minute, return on a report and stay visible for attention", async () => {
  const { isQuiet } = await import("../web/presence.ts");
  const s = { updated: 100, attention: null };
  assert(!isQuiet(s, 159.99));
  assert(isQuiet(s, 160));
  assert(!isQuiet({ ...s, updated: 161 }, 161));
  const waiting = { ...s, attention: "Waiting on you", attentionSince: 100 };
  assert(!isQuiet(waiting, 399));
  assert(isQuiet(waiting, 400));
  assert(isQuiet({ ...waiting, updated: 390 }, 450));
  assert(!isQuiet({ ...waiting, attention: "Blocked" }, 500));
});
test("pulse responds only to active delivery tickets and its speed is capped", async () => {
  const { ticketPulse } = await import("../web/sessionModel.ts");
  const pulse = (...stages) => ticketPulse(stages.map((stage) => ({ stage })));
  assert.equal(pulse("New", "Done").hz, 0);
  assert.equal(pulse("Building", "Done").hz, 1 / 4);
  assert.equal(pulse("Building", "Merging").hz, Math.sqrt(2) / 4);
  assert.equal(pulse(...Array(12).fill("Building")).hz, 1 / 1.5);
});
test("detail rates isolate the selected session across agents, sources, siblings and clock windows", async () => {
  const { sessionRate } = await import("../web/sessionModel.ts");
  const parent = {
    agent: "Codex",
    source: "Local",
    session: "a",
    measured: 1,
    cacheReadTokens: 900,
    ended: 0,
  };
  const own = { ...parent, second: 99, fresh: 300, cache: 600 };
  const sibling = { ...own, session: "b", fresh: 1800, cache: 60 };
  const rows = [
    own,
    sibling,
    { ...own, source: "Cloud" },
    { ...own, agent: "Claude" },
    { ...own, second: 70 },
    { ...own, second: 101 },
  ];
  assert.equal(sessionRate(parent, rows, 100), 10);
  assert.equal(sessionRate(parent, rows, 100, "cache"), 20);
  assert.equal(sessionRate(sibling, rows, 100), 60);
  assert.equal(sessionRate(parent, rows, 69), 0);
  assert.equal(sessionRate(parent, [{ ...own, fresh: null }], 100), null);
  assert.equal(sessionRate({ ...parent, ended: 1 }, rows, 100), null);
});

test("hour marks spread apart smoothly and follow different brightness phases", async () => {
  const { hourTrail } = await import("../web/sessionModel.ts");
  for (let t = 7210; t < 7270; t += 0.25) {
    const a = hourTrail(t, 31, 0),
      b = hourTrail(t, 31, 1);
    assert(Math.abs(b.angle - a.angle - Math.PI) < 0.4);
    assert(a.opacity > 0 && b.opacity > 0);
  }
  assert.notEqual(
    hourTrail(7210, 31, 0).opacity,
    hourTrail(7210, 31, 1).opacity,
  );
});
test("ticket orbits rise, fall, change opacity and never overtake", async () => {
  const { ticketOrbit } = await import("../web/sessionModel.ts");
  const points = Array.from({ length: 240 }, (_, i) =>
    ticketOrbit(i / 4, 51, 3, 0, 10, "Building", 0.6),
  );
  assert(
    Math.max(...points.map((p) => p.radius)) -
      Math.min(...points.map((p) => p.radius)) >
      0.025,
  );
  assert(
    Math.max(...points.map((p) => p.alpha)) -
      Math.min(...points.map((p) => p.alpha)) >
      0.24,
  );
  for (const [i, p] of points.entries()) {
    assert(p.radius >= 1.115 - 1e-9 && p.radius <= 1.205 + 1e-9);
    if (i) assert(p.angle > points[i - 1].angle);
    assert(p.angle < ticketOrbit(i / 4, 51, 8, 1, 10, "Merging", 0.6).angle);
  }
});

test("time, context and both kinds of trail have bounded continuous drift", async () => {
  const { orbitDrift, hourTrail, ticketOrbit } =
    await import("../web/sessionModel.ts");
  const samples = [[], [], [], []];
  for (let i = 0; i <= 1200; i++) {
    const t = 8123 + i / 20;
    const angle = Math.PI * 0.35;
    const rim = 1.03 + orbitDrift(angle, t, 213);
    const inner = 0.975 + orbitDrift(angle, t, 213, 1);
    const hour = hourTrail(t, 213, 1);
    const ticket = ticketOrbit(t, 213, 21, 1, 2, "Merging", 0.3);
    assert(rim - inner > 0.045);
    assert(
      Math.abs(orbitDrift(0, t, 213) - orbitDrift(2 * Math.PI, t, 213)) < 1e-10,
    );
    if (i === 0)
      assert.notEqual(hour.radius, hourTrail(t, 213, 1, 0.19).radius);
    for (const [j, v] of [rim, inner, hour.radius, ticket.radius].entries()) {
      const prior = samples[j].at(-1);
      if (prior !== undefined) assert(Math.abs(v - prior) < 0.003);
      samples[j].push(v);
    }
  }
  for (const row of samples) {
    const excursion = Math.max(...row) - Math.min(...row);
    assert(excursion > 0.012 && excursion < 0.09);
  }
});

test("scale and opacity start at zero and reach zero again at departure", () => {
  const arrival = updateLife(undefined, 50, true, false, 10);
  const exit = updateLife(arrival, 55, false, false, 10);
  assert.deepEqual(
    [50, 51.5, 53].map((now) => opacity(arrival, now)),
    [0, 0.5, 1],
  );
  assert.deepEqual(
    [55, 57, 59].map((now) => opacity(exit, now)),
    [1, 0.5, 0],
  );
  assert.equal(updateLife(exit, 59, false, false, 10), undefined);
});

test("quiet sessions shrink over 15 seconds and wake without a jump", () => {
  const active = updateLife(undefined, 0, true, false, 0);
  const fading = updateLife(active, 60, false, false, 0, 60);
  assert.equal(opacity(fading, 60), 1);
  assert.equal(opacity(fading, 67.5), 0.5);
  assert.equal(opacity(fading, 75), 0);
  assert.equal(updateLife(fading, 75, false, false, 0, 60), undefined);
  assert.equal(updateLife(active, 600, false, false, 0, 60), undefined);
  const awake = updateLife(fading, 67.5, true, false, 0);
  assert.equal(opacity(awake, 67.5), 0.5);
  assert.equal(opacity(awake, 70.5), 1);
  const ended = updateLife(active, 20, false, false, 0);
  assert.equal(opacity(ended, 24), 0);
});
test("departures curve in different directions without a shared destination", async () => {
  const { exitDrift } = await import("../web/presence.ts");
  const bearings = new Set();
  for (let i = 0; i < 20; i++) {
    const p = exitDrift(i * 47, 100, 0.5),
      q = exitDrift(i * 47, 100, 1);
    assert.ok(Math.abs(Math.hypot(p.x, p.y) - 50) < 1e-8);
    assert.ok(Math.abs(p.x * q.y - p.y * q.x) > 100);
    bearings.add(Math.sign(q.x) + "," + Math.sign(q.y));
  }
  assert.equal(bearings.size, 4);
});
test("active children and attention preserve their ancestry only", async () => {
  const { visibleFamily } = await import("../web/presence.ts");
  const s = { updated: 1, attention: null };
  const all = [
    { id: "parent", s },
    { id: "child", parent: "parent", s },
    { id: "leaf", parent: "child", s: { ...s, updated: 90 } },
    { id: "unrelated", s },
  ];
  assert.deepEqual(
    visibleFamily(all, 100).map((i) => i.id),
    ["parent", "child", "leaf"],
  );
  assert.deepEqual(visibleFamily(all, 150), []);
  all[2].s.attention = "Waiting on you";
  assert.equal(visibleFamily(all, 389).length, 3);
  assert.deepEqual(visibleFamily(all, 390), []);
});
test("a confirmed close during drift continues from its current size", () => {
  const active = updateLife(undefined, 0, true, false, 0);
  const idle = updateLife(active, 60, false, false, 0, 60);
  const closed = updateLife(idle, 65, false, false, 0);
  assert.equal(opacity(closed, 65), opacity(idle, 65));
  assert.equal(updateLife(closed, 69, false, false, 0), undefined);
});
