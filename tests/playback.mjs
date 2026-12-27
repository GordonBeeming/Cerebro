import test from "node:test";
import assert from "node:assert/strict";
import {
  delay,
  timeline,
  frameCounter,
  historyTrace,
  plotWindow,
  windowMinutes,
} from "../web/playback.ts";

const t = 60000;
const agents = ["Codex", "Claude"];
const burst = { agent: "Codex", second: t, tokens: 50000 };
const next = { agent: "Claude", second: t + 1, tokens: 2000 };
const usage = [{ agent: "Codex", minute: 1000, tokens: 50000 }];
const at = (rates, elapsed) =>
  rates.reduce((sum, r) => sum + r(t + elapsed - delay), 0);

test("first report starts immediately and reaches its target in exactly 10s", () => {
  assert.equal(delay, 10);
  const rates = timeline(agents, usage, [burst]);
  assert.equal(at(rates, 0), 0);
  assert(at(rates, 0.05) > 0);
  assert.equal(at(rates, 5), 25000);
  assert.equal(at(rates, 10), 50000);
  assert.equal(at(rates, 60), 50000);
  assert.equal(at(rates, 65), 25000);
  assert.equal(at(rates, 70), 0);
});
test("reports a second apart preserve the intervening system-wide total", () => {
  const first = timeline(agents, usage, [burst]);
  const both = timeline(agents, usage, [next, burst]);
  for (let i = 0; i <= delay * 10; i++)
    assert.equal(at(first, i / 10), at(both, i / 10));
  assert.equal(at(both, 10), 50000);
  assert.equal(at(both, 10.5), 51000);
  assert.equal(at(both, 11), 52000);
  assert.equal(both[0](t + 1), 50000);
  assert.equal(both[1](t + 1), 2000);
});
test("repeated snapshots, gaps, simultaneous reports and rollover preserve totals", () => {
  const later = { ...next, second: t + 45 };
  const rates = timeline(agents, usage, [
    later,
    burst,
    { ...burst, tokens: 1000 },
  ]);
  assert.equal(at(rates, 10), 51000);
  assert.equal(at(rates, 45), 51000);
  assert.equal(at(rates, 50), 52000);
  assert.equal(at(rates, 55), 53000);
  assert.equal(at(rates, 70), 2000);
  const total = timeline(agents, usage, [later, burst], 900);
  assert.equal(at(total, 90), 52000);
});
test("minute-only history and timestamped samples are never added twice", () => {
  const rates = timeline(
    agents,
    [{ ...usage[0], tokens: 58000 }],
    [burst],
    900,
  );
  assert.equal(at(rates, 100), 58000);
  assert.equal(at(timeline(agents, [], []), 0), 0);
});

test("local frames fill a one-second interval without another report", () => {
  const rates = timeline(agents, usage, [burst, next]);
  const read = (s) => rates.reduce((n, rate) => n + rate(s), 0);
  const frame = frameCounter();
  const values = Array.from({ length: 61 }, (_, i) =>
    Math.round(frame(t + i / 60, read)),
  );
  assert.equal(values[0], 50000);
  assert.equal(values[30], 51000);
  assert.equal(values[60], 52000);
  assert.equal(new Set(values).size, 61);
});
test("a revised destination does not snap the in-flight number", () => {
  const frame = frameCounter();
  const original = (s) => s * 1000;
  const revised = (s) => s * 2000;
  assert.equal(frame(0, original), 0);
  assert.equal(frame(0.5, original), 500);
  assert.equal(frame(0.5, revised), 500);
  assert.equal(frame(0.75, revised), 1250);
  assert.equal(frame(1, revised), 2000);
});

test("cold start in the middle of a ramp equals uninterrupted playback without any subsequent messages", () => {
  const read = timeline(agents, usage, [burst])[0];
  const continuous = frameCounter();
  for (let i = 0; i < delay; i++) continuous(t - delay + i, read);
  const loaded = frameCounter();
  const first = t - 0.25;
  assert.equal(loaded(first, read), continuous(first, read));
  assert.equal(loaded(first, read), read(first));
  assert.equal(loaded(t, read), 50000);
});

test("moving clock advances peaks and ticks through silent intervals", () => {
  for (const width of [350, 720, 1194, 1600, 3000]) {
    const minutes = windowMinutes(width);
    const before = plotWindow(t, minutes),
      after = plotWindow(t + 35, minutes);
    assert(after.position(t - 10) < before.position(t - 10));
    for (let i = 0; i <= 100; i++) {
      const fraction = i / 100;
      assert(
        Math.abs(before.position(before.timeAt(fraction)) - fraction) < 1e-7,
      );
      if (i) assert(before.timeAt(fraction) > before.timeAt((i - 1) / 100));
    }
  }
});
test("linear live edge gives way to 2x, 4x and 8x older intervals", () => {
  const p = plotWindow(t, windowMinutes(1200));
  assert.deepEqual(
    [1, 0.75, 0.5, 0.25, 0].map((f) => t - p.timeAt(f)),
    [0, 25, 75, 175, 375],
  );
  assert(Math.abs((p.position(t) - p.position(t - 1)) * 1200 - 12) < 1e-8);
  const speed = (a, b) => (p.position(t - a) - p.position(t - b)) / (b - a);
  for (const boundary of [25, 75])
    assert(
      Math.abs(
        speed(boundary - 0.01, boundary) - speed(boundary, boundary + 0.01),
      ) < 0.00001,
    );
  assert.equal(windowMinutes(3200), 15);
});

test("history keeps a crest between five-second marks", () => {
  const [read] = timeline(["Codex"], [], [{ ...burst, second: t + 2 }], 1);
  const trace = historyTrace(t - 0.5, t + 4.5, read);
  assert.equal(trace.peak, burst.tokens);
  assert.equal(trace.crest, t + 2);
  assert.deepEqual(trace.ticks, [t - 0.5, t + 2, t + 3, t + 4.5]);
  assert.deepEqual(trace.values, trace.ticks.map(read));
});

test("history clips ramps to the visible edges", () => {
  const [read] = timeline(agents, usage, [burst]);
  const rising = historyTrace(t - 13.75, t - 2.25, read);
  assert.equal(rising.peak, 38750);
  assert.equal(rising.crest, t - 2.25);
  assert.deepEqual(rising.ticks, [t - 13.75, t - 10, t - 2.25]);

  const falling = historyTrace(t + 45.75, t + 76.25, read);
  assert.equal(falling.peak, 50000);
  assert.equal(falling.crest, t + 45.75);
  assert.deepEqual(falling.ticks, [t + 45.75, t + 50, t + 60, t + 76.25]);
});

test("history uses the first visible point of a plateau and omits an idle crest", () => {
  const [read] = timeline(agents, usage, [burst]);
  assert.equal(historyTrace(t - 0.75, t + 5.25, read).crest, t);
  assert.equal(historyTrace(t - 0.25, t + 5.75, read).crest, t);
  assert.equal(historyTrace(t + 0.25, t + 5.75, read).crest, t + 0.25);
  assert.deepEqual(historyTrace(t - 45.25, t - 31.75, read), {
    ticks: [t - 45.25, t - 31.75],
    values: [0, 0],
    peak: 0,
    crest: null,
  });
});

test("only measured work produces a packet and a single bounded response", async () => {
  const { impulses } = await import("../web/activity.ts");
  assert.deepEqual(impulses([], t), []);
  assert.deepEqual(impulses([{ second: t, tokens: 0 }], t), []);
  assert.deepEqual(impulses([burst], t - 4), []);
  assert.equal(impulses([burst], t - 1)[0].age, -1);
  assert.equal(impulses([burst], t)[0].age, 0);
  assert.equal(impulses([burst], t + 1)[0].age, 1);
  assert.deepEqual(impulses([burst], t + 6), []);
  assert.deepEqual(impulses([burst], t + 29), []);
});
test("the subtle peak stays on the correct edge and vanishes at zero", () => {
  for (const dir of [-1, 1]) {
    const trace = historyTrace(0, 120, (s) => (dir < 0 ? 120 - s : s));
    assert.equal(trace.crest, dir < 0 ? 0 : 120);
    assert.equal(trace.peak, 120);
  }
  assert.equal(historyTrace(0, 120, () => 0).crest, null);
});

test("ribbon flows through uneven samples without moving or overshooting peaks", async () => {
  const { ribbon } = await import("../web/playback.ts");
  const xs = [0, 18, 19, 21, 32, 64, 70, 93, 93.1, 1194];
  const ys = [100, 70, 18, 65, 95, 40, 40, 10, 60, 100];
  const { path, heightAt } = ribbon(xs, ys);
  assert(path.startsWith("M0.000 100.000C"));
  assert(path.endsWith("1194.000 100.000"));
  assert(!path.includes("L"));
  xs.forEach((x, i) => {
    assert(Math.abs(heightAt(x) - ys[i]) < 0.001);
    if (!i) return;
    for (let j = 1; j < 40; j++) {
      const y = heightAt(x + ((xs[i - 1] - x) * j) / 40);
      assert(
        y >= Math.min(ys[i], ys[i - 1]) - 0.0001 &&
          y <= Math.max(ys[i], ys[i - 1]) + 0.0001,
      );
    }
  });
  assert(Math.abs(heightAt(93.0001) - 10) < 0.01);
  assert(Math.abs(heightAt(67) - 40) < 0.001);
});

test("dense shoulders soften without moving the visible peak, idle line or ends", async () => {
  const { softenCrowded } = await import("../web/playback.ts");
  const values = [8, 0, 7, 19, 5, 16, 9];
  const visible = softenCrowded([0, 1, 10, 12, 15, 17, 24], values);
  assert.deepEqual(
    [visible[0], visible[1], visible[3], visible[6]],
    [8, 0, 19, 9],
  );
  assert(visible[4] > 5 && visible[4] < 16);
  assert.equal(Math.max(...visible), 19);
});
test("cache reads never flow into the main t/s calculation", async () => {
  const { perSecond } = await import("../web/playback.ts");
  const [read] = perSecond(
    ["Codex"],
    [
      { agent: "Codex", second: t, tokens: 514243, fresh: 510 },
      { agent: "Codex", second: t, tokens: 300000, fresh: null },
    ],
  );
  assert.equal(read(t), 17);
  assert.equal(read(t - 5), 8.5);
  assert.equal(read(t + 30), 0);
});

test("five Astra or Fable sessions outweigh twenty Luna at equal raw rates", async () => {
  const { modelRates } = await import("../web/playback.ts");
  const rows = (n, model) =>
    Array.from({ length: n }, () => ({
      agent: "Codex",
      model,
      second: t,
      fresh: 30,
      tokens: 500000,
    }));
  for (const model of ["gpt-6.3-astra", "claude-fable-5-2"]) {
    const heavy = rows(5, model);
    const [a] = modelRates(heavy),
      [b] = modelRates(rows(20, "gpt-6-luna"));
    assert.equal(a.raw(t) * a.weight, 20);
    assert.equal(b.raw(t) * b.weight, 1);
    assert.equal(a.raw(t - 5) * a.weight, 10);
    assert.equal(a.raw(t + 30), 0);
    assert.equal(a.raw(t), 5);
    assert.equal(heavy[0].tokens, 500000);
    assert.equal(heavy[0].fresh, 30);
  }
});

test("standard input and output blend relative to Sonnet, with explicit fallback", async () => {
  const { burnWeight } = await import("../web/playback.ts");
  for (const [model, weight] of [
    ["ASTRA", 4],
    ["gpt-6.3-astra-20261228", 4],
    ["claude-fable-5-2[1m]", 4],
    ["claude-opus-5-6-20261003[1M]", 2],
    ["claude-fable-5-2", 4],
    ["claude-opus-5-5", 2],
    ["claude-opus-5-6", 2],
    ["claude-sonnet-5-6", 1],
    ["claude-sonnet-5-5", 1],
    ["gpt-6.1-sol", 1],
    ["gpt-6.2-sol", 1],
    ["gpt-6-luna", 0.05],
    ["claude-haiku-5-5", 0.05],
  ])
    assert.deepEqual(burnWeight(model), { weight, fallback: false });
  assert.deepEqual(burnWeight("other"), { weight: 1.25, fallback: true });
});

test("weights apply per sample before blending, with missing models at 1.25x and missing cache measurements omitted", async () => {
  const { modelRates } = await import("../web/playback.ts");
  const sample = { agent: "Codex", second: t, tokens: 5000, fresh: 30 };
  const models = modelRates([
    sample,
    { ...sample, model: null },
    { ...sample, model: "Astra" },
    { ...sample, model: "astra", fresh: null },
    { ...sample, model: "luna", second: t + 1 },
  ]);
  const read = (time) => models.reduce((n, r) => n + r.raw(time) * r.weight, 0);
  assert.equal(read(t), 6.5);
  assert.equal(read(t + 1), 6.55);
  assert.equal(read(t + 30), 0.05);
});
