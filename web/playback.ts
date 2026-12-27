// Playback lag and rolling-rate duration are independent.
export const delay = 10;
type Sample = { agent: string; second: number; tokens: number };
type Bucket = { agent: string; minute: number; tokens: number };

// Use the same keyframes across providers. When Codex reports at t and Claude
// at t+1, the combined value must hit both system totals exactly one second apart.
export function timeline(
  agents: string[],
  usage: Bucket[],
  samples: Sample[],
  span = 60,
) {
  const changes = new Map<number, Float64Array>();
  const legacy = agents.map(() => new Map<number, number>());
  function change(second: number, index: number, delta: number) {
    const row = changes.get(second) ?? new Float64Array(agents.length);
    row[index] += delta;
    changes.set(second, row);
  }
  function add(second: number, index: number, tokens: number) {
    if (tokens <= 0) return;
    change(second, index, tokens);
    change(second + span, index, -tokens);
  }
  for (const u of usage) {
    const row = legacy[agents.indexOf(u.agent)];
    if (row) row.set(u.minute, (row.get(u.minute) ?? 0) + u.tokens);
  }
  for (const s of samples) {
    const i = agents.indexOf(s.agent);
    if (!legacy[i]) continue;
    add(s.second, i, s.tokens);
    // The minute rollup already includes each timestamped report.
    const minute = Math.floor(s.second / 60);
    legacy[i].set(minute, (legacy[i].get(minute) ?? 0) - s.tokens);
  }
  // Older imports have only minute precision. Their bucket boundaries serve
  // as checkpoints, independent of the time this snapshot was loaded.
  legacy.forEach((row, i) =>
    row.forEach((tokens, minute) => add(minute * 60, i, tokens)),
  );

  const times = [...changes.keys()].sort((a, b) => a - b);
  const values = agents.map(() => new Float64Array(times.length));
  times.forEach((t, j) => {
    const deltas = changes.get(t);
    if (!deltas) return;
    values.forEach((v, i) => {
      v[j] = (v[j - 1] ?? 0) + deltas[i];
    });
  });
  return values.map((row) => (playhead: number) => {
    let lo = 0,
      hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (times[mid] <= playhead) lo = mid + 1;
      else hi = mid;
    }
    const from = row[lo - 1] ?? 0;
    if (lo === times.length) return from;
    // A new target starts affecting the screen at arrival, never earlier.
    // Once targets are queued, interpolate between their original timestamps.
    const until = times[lo];
    const start = Math.max(until - delay, times[lo - 1] ?? -Infinity);
    if (playhead <= start) return from;
    return from + ((row[lo] - from) * (playhead - start)) / (until - start);
  });
}

// Keep the current frame when a report arrives partway through a second.
// Only the remaining portion of the transition needs a new destination.
export function frameCounter() {
  let start = 0,
    finish = 0,
    from = 0,
    to = 0;
  function current(t: number) {
    if (t >= finish || finish === start) return to;
    return from + (to - from) * Math.max(0, (t - start) / (finish - start));
  }
  return (t: number, read: (second: number) => number) => {
    const second = Math.floor(t);
    const target = read(second + 1);
    if (finish !== second + 1) {
      from = finish === second ? to : read(second);
      start = second;
      finish = second + 1;
      to = target;
    } else if (target !== to) {
      from = current(t);
      start = t;
      to = target;
    }
    return current(t);
  };
}

// At twelve CSS pixels per second the live quarter of a 1200px screen
// holds 25 seconds. Each older quarter holds twice as much elapsed time.
export function windowMinutes(width: number) {
  return (Math.max(8, Math.min(60, width / 48)) * 15) / 60;
}

// Distance in quarters, from the right. A Hermite join matches the slope of
// the linear live interval and the logarithmic tail at both boundaries.
function distance(age: number) {
  if (age <= 1) return age;
  if (age >= 3) return Math.log2(1 + age);
  const t = (age - 1) / 2;
  return (
    1 +
    2 * t +
    (-1 - 1 / (2 * Math.LN2)) * t * t +
    (1 / (2 * Math.LN2)) * t * t * t
  );
}
function ageAt(q: number) {
  if (q <= 1) return q;
  if (q >= 2) return 2 ** q - 1;
  let lo = 1,
    hi = 3;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (distance(mid) < q) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// Timeline keyframes and ramp starts are whole seconds. Between them the
// aggregate is linear, so only the two clipped edges need fractional reads.
export function historyTrace(
  start: number,
  end: number,
  read: (second: number) => number,
) {
  const ticks: number[] = [];
  const values: number[] = [];
  let peak = 0;
  let crest: number | null = null;

  function add(second: number) {
    const value = read(second);
    if (value > peak) {
      peak = value;
      crest = second;
    }
    const length = ticks.length;
    if (length >= 2 && ticks[length - 1] !== crest) {
      const a = ticks[length - 2];
      const b = ticks[length - 1];
      const from = values[length - 2];
      const middle = values[length - 1];
      const expected = from + ((value - from) * (b - a)) / (second - a);
      const rounding = 8 * Number.EPSILON * Math.max(1, from, middle, value);
      if (Math.abs(middle - expected) <= rounding) {
        ticks.pop();
        values.pop();
      }
    }
    ticks.push(second);
    values.push(value);
  }

  add(start);
  for (let second = Math.floor(start) + 1; second < end; second++) add(second);
  if (end > start) add(end);
  return { ticks, values, peak, crest };
}

export function plotWindow(end: number, minutes: number) {
  const span = minutes * 60;
  const start = end - span;
  const unit = span / 15;
  const position = (second: number) => 1 - distance((end - second) / unit) / 4;
  const timeAt = (fraction: number) =>
    end - unit * ageAt(4 * (1 - Math.max(0, Math.min(1, fraction))));
  return { span, start, position, timeAt };
}

// Keep the measured knots and the straight baseline. Both control heights
// stay between each pair of samples, so a bend can't invent a higher peak.
export function ribbon(xs: number[], ys: number[]) {
  const slope = xs.map((x, i) =>
    i ? (ys[i] - ys[i - 1]) / (x - xs[i - 1]) : 0,
  );
  const tangent = slope.map((left, i) => {
    const right = slope[i + 1] ?? 0;
    return left * right > 0
      ? Math.sign(left) * Math.min(Math.abs(left), Math.abs(right))
      : 0;
  });
  const number = (v: number) => v.toFixed(3);
  const segments = xs.slice(1).map((end, i) => {
    const start = xs[i];
    const reach = (end - start) * 0.425;
    return [
      start + reach,
      ys[i] + tangent[i] * reach,
      end - reach,
      ys[i + 1] - tangent[i + 1] * reach,
      end,
      ys[i + 1],
    ];
  });
  const path =
    "M" +
    number(xs[0]) +
    " " +
    number(ys[0]) +
    segments.map((s) => "C" + s.map(number).join(" ")).join("");
  // The scrubber tracks the painted edge. Its numeric readout remains the
  // actual rolling rate at the selected timestamp.
  function heightAt(x: number) {
    const i = segments.findIndex((s) => x <= s[4]);
    if (i < 0) return ys[ys.length - 1];
    const [ax, ay, bx, by, ex, ey] = segments[i];
    const bezier = (a: number, b: number, c: number, d: number, t: number) => {
      const s = 1 - t;
      return (
        s * s * s * a + 3 * s * s * t * b + 3 * s * t * t * c + t * t * t * d
      );
    };
    let lo = 0,
      hi = 1;
    for (let k = 0; k < 18; k++) {
      const mid = (lo + hi) / 2;
      if (bezier(xs[i], ax, bx, ex, mid) < x) lo = mid;
      else hi = mid;
    }
    return bezier(ys[i], ay, by, ey, (lo + hi) / 2);
  }
  return { path, heightAt };
}

// When a turn is only a couple of pixels wide, soften its shoulders rather
// than drawing two nearly vertical walls. Never move the visible peak,
// an idle interval, or the current value. Only the display uses this pass.
export function softenCrowded(xs: number[], ys: number[]) {
  const highest = Math.max(...ys);
  return ys.map((value, i) => {
    if (!i || i === ys.length - 1 || !value || value === highest) return value;
    let weighted = value,
      weight = 1;
    for (const direction of [-1, 1]) {
      for (let j = i + direction; j >= 0 && j < ys.length; j += direction) {
        const distance = Math.abs(xs[j] - xs[i]);
        if (distance >= 13) break;
        const influence = (1 - distance / 13) ** 2;
        weighted += ys[j] * influence;
        weight += influence;
      }
    }
    return weighted / weight;
  });
}

// Never substitute a gross increment
// for a missing cache baseline, or the scale jumps by orders of magnitude.
export const rateSeconds = 30;
export function perSecond(
  agents: string[],
  rows: (Sample & { fresh?: number | null })[],
) {
  const samples = rows.flatMap((row) =>
    row.fresh == null ? [] : [{ ...row, tokens: row.fresh }],
  );
  return timeline(agents, [], samples, rateSeconds).map(
    (rate) => (time: number) => rate(time) / rateSeconds,
  );
}

// Standard input and output USD per million tokens, equally weighted
// relative to Sonnet ($2 + $10). Burn units are a relative index.
// https://developers.openai.com/api/docs/pricing
// https://platform.claude.com/docs/en/about-claude/pricing
type ModelPrice = [RegExp, number, number];
const sonnet: ModelPrice = [/^claude-sonnet-5-[56]$/, 2, 10];
const prices: ModelPrice[] = [
  sonnet,
  [/^(?:gpt-6\.3-astra|astra|claude-fable-5-2|fable)$/, 8, 40],
  [/^claude-opus-5-[56]$/, 4, 20],
  [/^gpt-6\.[12]-sol$/, 2, 10],
  [/^(?:gpt-6-luna|luna|claude-haiku-5-5)$/, 0.1, 0.5],
];
export function burnWeight(model: string) {
  // A dated snapshot and an explicit context option retain the base model's rate.
  const base = model
    .trim()
    .toLowerCase()
    .replace(/(?:-\d{8}|\[1m\])+$/, "");
  const price = prices.find(([pattern]) => pattern.test(base));
  if (!price) return { weight: 1.25, fallback: true };
  const [, input, output] = price;
  return {
    weight:
      Math.round((input + output) * 100) /
      Math.round((sonnet[1] + sonnet[2]) * 100),
    fallback: false,
  };
}

// Use one shared interpolation timeline across models, including when a
// session switches models. Never change raw samples or the cache trace.
export function modelRates(
  rows: (Sample & { fresh?: number | null; model?: string | null })[],
) {
  const grouped = rows.map((row) => ({
    ...row,
    agent: row.model?.trim() || "Unknown model",
  }));
  const names = [...new Set(grouped.map((row) => row.agent))].sort();
  const rates = perSecond(names, grouped);
  return names.map((model, i) => ({
    model,
    ...burnWeight(model),
    raw: rates[i],
  }));
}
