import { useStudioClock } from "./studioClock";
import {
  useState,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
} from "react";
import type { Session } from "./data";
import {
  sessionRate,
  orbitDrift,
  hourTrail,
  ticketOrbit,
  ticketPulse,
  durationText,
  elapsedDial,
  recentWork,
  windowShare,
  stageColor,
  describe,
  telemetry,
  type Channel,
} from "./sessionModel";
import { nameOf } from "./data";
import { delay } from "./playback";
import {
  currentAttention,
  isQuiet,
  visibleFamily,
  idleAfter,
  exitDrift,
  updateLife,
  progress,
  opacity,
  smooth,
  type Lifetime,
} from "./presence";
import { childRatio, layout, resizePositions } from "./constellation";

type Body = ReturnType<typeof describe>[number];
type Signal = ReturnType<typeof telemetry>;
type G = CanvasRenderingContext2D;
const { PI, sin, cos } = Math;
const tau = PI * 2;
const hue = (h: number, l = 64) => "hsl(" + h + " 98% " + l + "%)";

function halo(
  g: G,
  x: number,
  y: number,
  r: number,
  h: number,
  opacity: number,
) {
  if (r <= 0) return;
  const a = g.createRadialGradient(x, y, 0, x, y, r);
  a.addColorStop(0, hue(h, 82));
  a.addColorStop(0.18, hue(h, 42));
  a.addColorStop(0.54, "hsl(" + h + " 90% 40% / .24)");
  a.addColorStop(1, "hsl(" + h + " 95% 20% / 0)");
  g.globalAlpha = opacity;
  g.fillStyle = a;
  g.fillRect(x - r, y - r, 2 * r, 2 * r);
}

// Each family is a different parametric surface. A session's stable phase
// keeps two instances of the same model distinguishable after a refresh.
function projection(
  model: string,
  u: number,
  v: number,
  time: number,
  phase: number,
) {
  const a = u * tau,
    b = v * tau,
    twist = b + time + phase;
  let x, y, z;
  switch (model) {
    case "astra": {
      const fold = twist + 3 * a + 0.55 * sin(2 * a + time);
      const rho = 0.68 + 0.235 * cos(fold) + 0.095 * sin(4 * a + time);
      x = rho * cos(a);
      y = rho * sin(a);
      z = 0.3 * sin(3 * a + phase) + 0.25 * sin(fold);
      break;
    }
    case "sol": {
      const lobes = 4 + (Math.floor(phase) % 5);
      const bend = b + 0.18 * sin(lobes * a + time) + 0.12 * sin(6 * b + time);
      const rho =
        0.7 + 0.21 * sin(lobes * a + twist) + 0.065 * cos(2 * lobes * a - b);
      x = rho * cos(a) * sin(bend);
      y = rho * sin(a) * sin(bend);
      z = rho * cos(bend);
      break;
    }
    case "spiral": {
      const radial = 0.54 + 0.32 * cos(3 * a + time) + 0.105 * cos(twist);
      x = radial * cos(2 * a);
      y = radial * sin(2 * a);
      z = 0.36 * sin(3 * a + time) + 0.11 * sin(twist);
      break;
    }
    case "terra": {
      const r = 0.86 + 0.12 * sin(5 * a + b + time);
      x = r * sin(b) * cos(a);
      y = 0.69 * cos(b) + 0.19 * sin(3 * a + time);
      z = r * sin(b) * sin(a);
      break;
    }
    case "luna":
    case "prism": {
      const r = 0.56 + 0.31 * cos(b + phase);
      x = r * cos(3 * a);
      y = 0.88 * sin(2 * a);
      z = 0.39 * sin(5 * a + twist);
      break;
    }
    default: {
      const r = 0.55 + 0.34 * cos(4 * a + time) + 0.1 * sin(twist);
      x = r * cos(a);
      y = r * sin(a);
      z = 0.28 * cos(3 * a + phase) + 0.2 * sin(b);
    }
  }
  return [x, y, z];
}
export function body(
  g: G,
  item: Body,
  status: Signal,
  r: number,
  t: number,
  kids: Body[],
  detail: number,
  visibility: Map<string, number> = new Map(),
  now = 0,
) {
  const { energy, events } = status;
  const child = Boolean(item.s.parentId);
  const h = item.hue;
  const seed = (item.seed % 628) / 100;
  const pulse = events.reduce((n, e) => Math.max(n, e.power), 0);
  const activity = item.s.attention
    ? 0
    : Math.min(1, energy * 0.8 + pulse * 0.42);
  const brightness =
    (item.s.attention ? 0.37 : 0.49 + 0.51 * activity) *
    Math.min(1, 0.48 + r / 150);
  const twist =
    (item.shape === "astra" ? 0.22 : seed * 0.38) + 0.27 * sin(t * 0.36 + seed);
  const pitch =
    (item.shape === "astra" ? 0.42 : 0.48) + 0.23 * sin(t * 0.4 + seed);
  const ct = cos(twist),
    st = sin(twist),
    cp = cos(pitch),
    sp = sin(pitch);
  const a = t * 0.23 + seed;
  g.save();
  g.rotate(a);
  halo(g, 0, 0, r * 1.5, h, 0.12 + 0.3 * activity);
  const rows = Math.max(12, Math.floor(42 * detail));
  const cols = Math.max(64, Math.floor(184 * detail));
  const base = r * (0.51 + 0.064 * item.tier) * (child ? 0.8 : 1);
  for (let i = 0; i < rows; i++) {
    const f = i / rows;
    const tint =
      h + (item.shape === "sol" ? 17 : 47) * sin(t * 0.24 + f * tau + seed);
    g.strokeStyle = hue(tint, 61);
    g.fillStyle = hue(tint, 72);
    g.globalAlpha = brightness * 0.32;
    g.lineWidth = 0.5 * Math.min(1, r / 80);
    g.beginPath();
    for (let j = 0; j <= cols; j++) {
      const u = j / cols;
      const [x, y, z] = projection(item.shape, u, f, t * 0.44, seed);
      const px = ct * x + st * z,
        depth = ct * z - st * x,
        py = cp * y + sp * depth;
      const near = (depth * cp - y * sp + 1) * 0.5;
      const scale = base * (0.9 + near * 0.13 + pulse * 0.07);
      const sx = px * scale,
        sy = py * scale;
      g.lineTo(sx, sy);
      const light = 0.5 + 0.5 * cos(t * 1.1 + u * 13 + f * 5);
      const size =
        (0.47 + near * 1.05 + light * 0.49) * Math.min(1.5, 0.49 + r / 180);
      g.globalAlpha = brightness * (0.18 + 0.57 * near + 0.24 * light);
      g.fillRect(sx, sy, size, size);
    }
    g.globalAlpha = brightness * (0.1 + 0.23 * activity);
    g.stroke();
  }
  // The halo opens with rolling burn, while individual reports alone release sparks.
  if (energy > 0.05) {
    const layers = 10 + Math.floor(energy * 16);
    for (let strand = 0; strand < layers; strand++) {
      const f = strand / layers;
      const start = t * 0.21 + strand * 2.4;
      g.beginPath();
      for (let j = 0; j <= 48; j++) {
        const u = j / 48,
          a = start + u * (1.05 + energy);
        const radius =
          r *
          (0.83 +
            energy * 0.13 * sin(3 * a + t + seed) +
            0.16 * sin(PI * u) * cos(f * tau + u * 4 + t));
        g.lineTo(
          radius * cos(a),
          radius * sin(a) * (0.85 + 0.14 * sin(start + t)),
        );
      }
      g.strokeStyle = hue(h + 35 * cos(start), 70);
      g.globalAlpha = energy ** 2 * (0.14 + 0.21 * f);
      g.lineWidth = 0.45 + f * 0.6;
      g.stroke();
    }
  }
  for (const e of events) {
    const f = (e.age + 3) / 9;
    const reach = base * (0.22 + f * 1.04);
    halo(g, 0, 0, r * 0.46, h, 0.51 * e.power);
    g.strokeStyle = hue(h, 83);
    g.globalAlpha = 0.38 * e.power;
    g.beginPath();
    g.arc(0, 0, reach, 0, tau);
    g.stroke();
    const sparks = Math.ceil(24 * e.strength);
    for (let j = 0; j < sparks; j++) {
      const turn = seed + (j * tau) / sparks + f;
      const rad = reach * (0.83 + 0.24 * sin(j * 9));
      halo(
        g,
        rad * cos(turn),
        rad * sin(turn),
        3 + r * 0.022,
        h + 25 * sin(j),
        e.power * 0.92,
      );
    }
  }
  g.restore();
  for (const kid of kids) {
    const alpha = visibility.get(kid.id) ?? 1;
    const age = Math.max(0, now - kid.s.started);
    const radius = r * (0.52 + 0.6 * smooth(age / 60));
    const theta =
      (kid.seed % 314) / 100 + t * (kid.s.source === "Cloud" ? -0.13 : 0.13);
    const k = 0.32 + 0.25 * cos(kid.seed) ** 2;
    g.save();
    g.rotate(theta);
    g.scale(alpha, alpha);
    g.strokeStyle = hue(kid.hue, 72);
    g.globalAlpha = 0.66 * alpha;
    g.lineWidth = 1;
    const orbit = (angle: number) => 1 + orbitDrift(angle, age, kid.seed);
    traceArc(g, radius, 0, tau, orbit, k);
    const phase = (age * tau) / 60;
    halo(
      g,
      radius * orbit(phase) * cos(phase),
      radius * orbit(phase) * k * sin(phase),
      kid.s.attention ? 16 : 8,
      kid.s.attention ? 38 : kid.hue,
      alpha,
    );
    g.restore();
  }
  if (child) {
    g.globalAlpha = 0.8;
    g.strokeStyle = hue(h, 80);
    g.lineWidth = 1.2;
    g.setLineDash([2, 5]);
    traceArc(
      g,
      r,
      0,
      tau,
      (a) =>
        0.9 +
        orbitDrift(
          a,
          now - (item.s.runStarted ?? item.s.started),
          item.seed,
          1,
        ),
    );
    g.setLineDash([]);
  }
  if (item.s.attention) {
    g.strokeStyle = "#ffbf62";
    g.lineWidth = 2;
    g.globalAlpha = 0.76 + 0.22 * sin(t * 3);
    const alertRim = (a: number) =>
      1.12 +
      orbitDrift(a, now - (item.s.runStarted ?? item.s.started), item.seed, 2);
    traceArc(g, r, 0, tau, alertRim);
    halo(g, 0, -r * alertRim(-PI / 2), 15, 38, 1);
  }
}

type Props = {
  channels: Channel[];
  playhead: number;
  open: (session: Session) => void;
  width: number;
  height: number;
};
export default function Orbs({
  channels,
  playhead,
  open,
  width,
  height,
}: Props) {
  const studioTime = useStudioClock();
  const studio = studioTime !== null;
  const [hover, setHover] = useState<{ id: string; right: boolean }>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const second = Math.floor(playhead + delay);
  const all = useMemo(() => describe(channels), [channels]);
  const openIds = useMemo(() => new Set(all.map((i) => i.id)), [all]);
  const items = useMemo(() => visibleFamily(all, second), [all, second]);
  const lifetimes = useRef(
    new Map<string, { life: Lifetime; item: Body; lastSeen: number }>(),
  );
  const motionRef = useRef(
    new Map<
      string,
      {
        x: number;
        y: number;
        r: number;
        spin: number;
        rest: number;
        beat: number;
        pace: number;
        gain: number;
      }
    >(),
  );
  const fieldRef = useRef({
    width,
    height,
    positions: [] as ReturnType<typeof layout>,
  });
  // Keep every button mounted throughout its lifetime, including the render
  // immediately before the animation loop detects a departure.
  const [retained, setRetained] = useState<Body[]>([]);
  const live = useRef({ items, playhead, openIds, studioTime });
  const refresh = useRef(() => {});
  useEffect(() => {
    live.current = { items, playhead, openIds, studioTime };
    refresh.current();
  }, [items, playhead, openIds, studioTime]);
  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext("2d");
    if (!node || !context) return;
    const g = context;
    const reduced = matchMedia("(prefers-reduced-motion:reduce)");
    const scale = Math.min(
      2,
      devicePixelRatio,
      Math.sqrt(2000000 / (width * height)),
    );
    node.width = Math.round(width * scale);
    node.height = Math.round(height * scale);
    g.setTransform(scale, 0, 0, scale, 0, 0);
    const motion = motionRef.current;
    const field = fieldRef.current;
    let positions = field.positions;
    if (field.width > 0 && field.height > 0 && width > 0 && height > 0) {
      const sx = width / field.width,
        sy = height / field.height;
      resizePositions(positions, sx, sy);
      resizePositions(motion.values(), sx, sy);
      field.width = width;
      field.height = height;
    }
    const memory = lifetimes.current;

    let prior = "";
    let retiringIds = "";
    const layer = document.createElement("canvas");
    const overlay = layer.getContext("2d");
    if (!overlay) return;
    layer.width = Math.ceil(Math.min(width, height) * scale);
    layer.height = layer.width;
    let frame = 0,
      last = -Infinity;
    function draw(ms: number) {
      if (!studio && !reduced.matches) frame = requestAnimationFrame(draw);
      if (document.hidden || (!studio && ms - last < 28)) return;
      const dt = Math.min(0.1, (ms - last) / 1000);
      last = ms;
      const t = live.current.studioTime ?? (reduced.matches ? 0 : ms / 1000);
      const { items: current, playhead } = live.current;
      const now = playhead + delay;
      if (studio) {
        memory.clear();
        motion.clear();
      }
      const active = new Set(current.map((v) => v.id));
      for (const item of current) {
        const old = memory.get(item.id);
        const life = updateLife(
          old?.life,
          now,
          true,
          !!item.parent,
          item.s.started,
        );
        if (life) {
          memory.set(item.id, { life, item, lastSeen: now });
        }
      }
      for (const [id, row] of memory) {
        if (active.has(id)) continue;
        const life = updateLife(
          row.life,
          now,
          false,
          false,
          row.item.s.started,
          live.current.openIds.has(id)
            ? (row.life.departed ??
                Math.max(
                  row.item.s.updated + idleAfter,
                  row.life.born,
                  row.lastSeen,
                ))
            : undefined,
        );
        if (!life || reduced.matches) {
          memory.delete(id);
          motion.delete(id);
        } else {
          const { s } = row.item;
          const attention = currentAttention(s, now);
          if (attention !== s.attention)
            row.item = { ...row.item, s: { ...s, attention } };
          row.life = life;
        }
      }
      const items = Array.from(memory.values(), (row) => row.item);
      const retiringSignature = JSON.stringify(items.map((item) => item.id));
      if (retiringSignature !== retiringIds) {
        retiringIds = retiringSignature;
        setRetained(items);
      }
      const lookup = new Map(items.map((item) => [item.id, item]));
      const visible = new Map<string, number>();
      const separate = new Map<string, number>();
      const mature = items.filter((item) => {
        const life = memory.get(item.id)?.life;
        if (!life) return false;
        const alpha = studio || reduced.matches ? 1 : opacity(life, now);
        visible.set(item.id, alpha);
        const f = item.parent ? progress(life, now) : 1;
        separate.set(item.id, reduced.matches && f > 0 ? 1 : f);
        return f > 0;
      });
      const quiet = new Set(
        mature.filter((item) => isQuiet(item.s, now)).map((item) => item.id),
      );
      const signature = JSON.stringify(
        mature.map((item) => [item.id, item.parent]),
      );
      if (prior !== signature) {
        field.positions = positions = layout(
          mature,
          width,
          height,
          studio ? [] : positions,
        );
        prior = signature;
      }
      const children = new Map<string, Body[]>();
      const signals = new Map<string, Signal>();
      for (const item of items) {
        signals.set(item.id, telemetry(item, playhead));
        if (!item.parent) continue;
        const siblings = children.get(item.parent) ?? [];
        siblings.push(item);
        children.set(item.parent, siblings);
      }
      for (const id of motion.keys()) if (!lookup.has(id)) motion.delete(id);
      const ease = studio || reduced.matches ? 1 : 1 - Math.exp(-dt * 0.72);
      for (const p of positions) {
        const item = lookup.get(p.id),
          signal = signals.get(p.id);
        if (!item || !signal) continue;
        const quietNow = quiet.has(item.id);
        const phase = item.seed % 997;
        const growth = separate.get(item.id) ?? 0;
        const size = growth * (visible.get(item.id) ?? 0);
        const host = item.parent ? motion.get(item.parent) : undefined;
        const button = buttons.current.get(p.id);
        const theta = host
          ? (item.seed % 314) / 100 +
            host.spin * (item.s.source === "Cloud" ? -0.13 : 0.13)
          : 0;
        const initial = {
          x: host && growth < 1 ? host.x + host.r * 0.96 * cos(theta) : p.x,
          y: host && growth < 1 ? host.y + host.r * 0.96 * sin(theta) : p.y,
          r: p.r,
          spin: phase,
          rest: quietNow ? 1 : 0,
          beat: 0,
          pace: 0,
          gain: 0,
        };
        const m = motion.get(p.id) ?? initial;
        const span = mature.length === 1 ? 0.139 : 0.096;
        m.rest += ((quietNow ? 1 : 0) - m.rest) * ease;
        const wander = reduced.matches ? 0 : span * p.r;
        const drift = exitDrift(
          item.seed,
          p.r,
          reduced.matches || active.has(item.id)
            ? 0
            : 1 - (visible.get(item.id) ?? 1),
        );
        const elapsed = Math.max(
          0,
          playhead + delay - (item.s.runStarted ?? item.s.started),
        );
        m.x +=
          (p.x + drift.x + wander * sin(elapsed * 0.39 + phase) - m.x) * ease;
        m.y +=
          (p.y + drift.y + wander * cos(elapsed * 0.49 + phase) - m.y) * ease;
        m.r += (p.r - m.r) * ease;
        if (host && !quiet.has(item.parent ?? "") && !quietNow)
          m.r = Math.min(m.r, host.r * childRatio);
        if (!reduced.matches && !quietNow)
          m.spin +=
            dt * (item.s.source === "Cloud" ? -1 : 1) * 1.8 * signal.energy;
        const hz =
          quietNow ||
          item.s.attention ||
          reduced.matches ||
          !active.has(item.id)
            ? 0
            : ticketPulse(item.issues).hz;
        // Integrate phase so changes to ticket membership never reset the beat.
        m.pace += (hz - m.pace) * (1 - Math.exp(-dt * 2));
        m.gain += ((hz ? 1 : 0) - m.gain) * (1 - Math.exp(-dt * 3));
        m.beat = (m.beat + m.pace * dt) % 1;
        if (studio) {
          const pos = item.s.studioPosition;
          if (pos) {
            m.x = pos.x * width;
            m.y = pos.y * height;
          }
          m.spin =
            phase +
            t * (item.s.source === "Cloud" ? -1 : 1) * 1.8 * signal.energy;
          m.beat = (t * hz) % 1;
          m.gain = hz ? 1 : 0;
        }
        motion.set(p.id, m);
        if (button) {
          button.dataset.state = quietNow ? "quiet" : "active";
          button.style.visibility =
            size > 0 && active.has(item.id) ? "visible" : "hidden";
          button.style.width = button.style.height =
            size * Math.max(36, m.r * 2.3) + "px";
        }
        if (button)
          button.style.transform =
            "translate3d(" + m.x + "px," + m.y + "px,0) translate(-50%,-50%)";
      }
      g.clearRect(0, 0, width, height);
      g.globalCompositeOperation = "lighter";
      for (const item of items) {
        const m = motion.get(item.id),
          parent = item.parent && motion.get(item.parent);
        if (!m || !parent) continue;
        const alpha =
          (visible.get(item.id) ?? 0) *
          (separate.get(item.id) ?? 0) *
          (visible.get(item.parent ?? "") ?? 0) *
          (1 - m.rest) *
          (1 - parent.rest);
        const dx = parent.x - m.x,
          dy = parent.y - m.y;
        const bend = item.seed % 2 === 0 ? 0.26 : -0.26;
        const cx = (m.x + parent.x) / 2 + dy * bend,
          cy = (m.y + parent.y) / 2 - dx * bend;
        const ink = g.createLinearGradient(m.x, m.y, parent.x, parent.y);
        ink.addColorStop(0, hue(item.hue));
        ink.addColorStop(
          1,
          hue(lookup.get(item.parent ?? "")?.hue ?? item.hue),
        );
        const childSignal = signals.get(item.id);
        const strength = childSignal?.energy ?? 0;
        g.strokeStyle = ink;
        for (let i = -3; i <= 3; i++) {
          const wave = (i / 3) * 0.09 * strength * sin(t * 0.87 + i);
          g.globalAlpha =
            alpha * (i === 0 ? 0.27 + strength * 0.29 : 0.18 * strength);
          g.lineWidth = i === 0 ? 1 : 0.75;
          g.beginPath();
          g.moveTo(m.x, m.y);
          g.quadraticCurveTo(
            cx + wave * dy,
            cy - wave * dx,
            parent.x,
            parent.y,
          );
          g.stroke();
        }
        for (const event of signals.get(item.id)?.events ?? []) {
          const f = (event.age + 3) / 9;
          const x =
            (1 - f) ** 2 * m.x + 2 * f * (1 - f) * cx + f * f * parent.x;
          const y =
            (1 - f) ** 2 * m.y + 2 * f * (1 - f) * cy + f * f * parent.y;
          halo(g, x, y, 25, item.hue, event.power * alpha);
          halo(g, x, y, 3, item.hue, alpha);
        }
      }
      for (const item of items) {
        const m = motion.get(item.id),
          signal = signals.get(item.id);
        if (!m || !signal) continue;
        const alpha =
          (visible.get(item.id) ?? 0) *
          (separate.get(item.id) ?? 0) *
          (1 - 0.53 * m.rest);
        if (alpha <= 0 || !overlay) continue;
        const target = alpha < 0.999 ? overlay : g;
        const half = layer.width / (2 * scale);
        target.save();
        if (target === overlay) {
          overlay.clearRect(0, 0, layer.width, layer.height);
          overlay.setTransform(scale, 0, 0, scale, half * scale, half * scale);
          overlay.globalCompositeOperation = "lighter";
        } else target.translate(m.x, m.y);
        // Scale the entire object, including its dials, trails and glow.
        // The same envelope sizes the hit target and drives its opacity.
        const size = (visible.get(item.id) ?? 0) * (separate.get(item.id) ?? 0);
        target.scale(size, size);
        if (m.r < 14) halo(target, 0, 0, m.r, item.hue, 0.8);
        else {
          target.save();
          const breath = 1 + 0.036 * m.gain * sin(PI * m.beat) ** 4;
          target.scale(breath, breath);
          body(
            target,
            item,
            signal,
            m.r,
            m.spin,
            children.get(item.id) ?? [],
            Math.min(1, m.r / 145, Math.sqrt(6 / mature.length)),
            visible,
            now,
          );
          target.restore();
          markings(target, item, m.r, playhead, reduced.matches);
        }
        target.restore();
        if (target === overlay) {
          g.globalAlpha = alpha;
          g.drawImage(layer, m.x - half, m.y - half, half * 2, half * 2);
          g.globalAlpha = 1;
        }
      }
    }
    function restart() {
      cancelAnimationFrame(frame);
      last = -Infinity;
      draw(performance.now());
    }
    refresh.current = () => {
      if (studio || reduced.matches) restart();
    };
    reduced.addEventListener("change", restart);
    document.addEventListener("visibilitychange", restart);
    restart();
    return () => {
      cancelAnimationFrame(frame);
      refresh.current = () => {};
      reduced.removeEventListener("change", restart);
      document.removeEventListener("visibilitychange", restart);
    };
  }, [width, height, studio]);
  const currentIds = new Set(items.map((item) => item.id));
  const inspected = items.find((i) => i.id === hover?.id);
  function reveal(id: string, target: HTMLButtonElement) {
    const box = target.getBoundingClientRect();
    const left = target.parentElement?.getBoundingClientRect().left ?? 0;
    setHover({ id, right: box.left - left + box.width / 2 <= width / 2 });
  }
  return (
    <div className="constellation" style={{ height }}>
      <canvas ref={canvas} aria-hidden="true" />
      {[...items, ...retained.filter((item) => !currentIds.has(item.id))].map(
        (item) => {
          const { s } = item;
          const rate = sessionRate(s, item.samples, playhead + delay);
          return (
            <button
              key={item.id}
              className="entity"
              disabled={!currentIds.has(item.id)}
              ref={(el) => {
                if (el) buttons.current.set(item.id, el);
                else buttons.current.delete(item.id);
              }}
              style={
                {
                  "--tone": hue(item.hue, 77),
                } as CSSProperties
              }
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") reveal(item.id, e.currentTarget);
              }}
              onMouseEnter={(e) => reveal(item.id, e.currentTarget)}
              onMouseLeave={() => setHover(undefined)}
              onPointerLeave={() => setHover(undefined)}
              onFocus={(e) => reveal(item.id, e.currentTarget)}
              onBlur={() => setHover(undefined)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setHover(undefined);
              }}
              onClick={() => {
                setHover(undefined);
                open(s);
              }}
              aria-describedby={hover?.id === item.id ? "orb-info" : undefined}
              aria-label={[
                s.agent,
                s.model,
                s.parentId ? "subagent" : "session",
                s.session,
                currentAttention(s, second),
                rate == null
                  ? "Rate unavailable"
                  : rate.toFixed(1) +
                    " tokens per second excluding cache reads",
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          );
        },
      )}
      {inspected && (
        <HoverSummary
          item={inspected}
          items={items}
          playhead={playhead}
          right={!!hover?.right}
        />
      )}
    </div>
  );
}

function traceArc(
  g: G,
  masterRadius: number,
  from: number,
  to: number,
  drift: (angle: number) => number,
  aspect = 1,
) {
  const steps = Math.max(1, Math.ceil(Math.abs(to - from) * 24));
  g.beginPath();
  for (let i = 0; i <= steps; i++) {
    const angle = from + ((to - from) * i) / steps;
    const radius = masterRadius * drift(angle);
    g.lineTo(radius * cos(angle), aspect * radius * sin(angle));
  }
  g.stroke();
}

export function markings(
  g: G,
  item: Body,
  r: number,
  playhead: number,
  reduced = false,
) {
  const { s, provider, issues } = item;
  const elapsed = Math.max(0, playhead + delay - (s.runStarted ?? s.started));
  const a = -PI / 2;
  const motionTime = reduced ? 0 : elapsed;
  const rim = (angle: number) =>
    1.03 + orbitDrift(angle, motionTime, item.seed);
  const context = (angle: number) =>
    0.975 + orbitDrift(angle, motionTime, item.seed, 1);
  g.save();
  g.globalCompositeOperation = "source-over";
  g.strokeStyle = hue(provider, 70);
  g.globalAlpha = 0.24;
  g.lineWidth = 1;
  traceArc(g, r, a, a + tau, rim);
  const dial = elapsedDial(elapsed);
  const hand = a + tau * dial.minutes;
  const energy = telemetry(item, playhead).energy;
  g.lineCap = "round";
  for (let i = 0; i < Math.min(24, dial.fullHours); i++) {
    const head = hourTrail(elapsed, item.seed, i, 0, motionTime);
    let prev = head;
    const length = Math.min(0.19, 3.75 / dial.fullHours);
    for (let k = 0; k < 10; k++) {
      const tail = k / 10;
      g.strokeStyle = hue(provider, 88);
      g.globalAlpha = head.opacity * (1 - tail) ** 1.35;
      g.lineWidth = Math.max(1.4, r * 0.021) * (1 - tail * 0.48);
      const next = hourTrail(
        elapsed,
        item.seed,
        i,
        length * (tail + 0.1),
        motionTime,
      );
      g.beginPath();
      g.moveTo(r * prev.x, r * prev.y);
      g.lineTo(r * next.x, r * next.y);
      g.stroke();
      prev = next;
    }
  }
  g.lineCap = "round";
  g.lineWidth = Math.max(1.5, r * 0.013);
  g.globalAlpha = 0.9;
  traceArc(g, r, a, hand, rim);
  const clock = r * rim(hand);
  halo(
    g,
    clock * cos(hand),
    clock * sin(hand),
    Math.max(5, r * 0.058),
    provider,
    1,
  );
  const fraction = windowShare(s);
  if (fraction != null) {
    g.strokeStyle = "#eee8ff";
    g.globalAlpha = 0.85;
    g.lineWidth = Math.max(1, r * 0.009);
    traceArc(g, r, a, a + tau * Math.min(1, fraction), context);
  }
  for (const sample of recentWork(item.rows, playhead)) {
    const age = playhead - sample.second;
    const angle = a + (tau * age) / 60;
    const start = r * (context(angle) - 0.067);
    const end =
      start - r * 0.175 * Math.sqrt(sample.tokens / (sample.tokens + 500));
    g.beginPath();
    g.moveTo(start * cos(angle), start * sin(angle));
    g.lineTo(end * cos(angle), end * sin(angle));
    g.lineWidth = Math.max(1.4, r * 0.018);
    g.strokeStyle = hue(provider, 82);
    g.globalAlpha = 0.95 * (1 - age / 60);
    g.stroke();
  }
  for (const [index, issue] of issues.entries()) {
    const pos = (secondsAgo: number) =>
      ticketOrbit(
        elapsed - secondsAgo,
        item.seed,
        issue.id,
        index,
        issues.length,
        issue.stage,
        energy,
        motionTime,
      );
    const head = pos(0);
    const color = stageColor[issue.stage] ?? stageColor.New;
    const duration = Math.min(6, 34 / issues.length);
    let prev = head;
    g.strokeStyle = color;
    for (let k = 1; k <= 24; k++) {
      const t = k / 24;
      const next = pos(t * duration);
      g.globalAlpha = head.alpha * (1 - t) ** 1.35;
      g.lineWidth = Math.max(1, r * 0.025) * (1 - t * 0.8);
      g.beginPath();
      g.moveTo(prev.x * r, prev.y * r);
      g.lineTo(next.x * r, next.y * r);
      g.stroke();
      prev = next;
    }
    const x = r * head.x,
      y = r * head.y;
    g.globalAlpha = head.alpha;
    g.fillStyle = color;
    g.shadowBlur = Math.min(10, r * 0.08);
    g.shadowColor = color;
    g.beginPath();
    g.arc(x, y, Math.max(1.7, r * 0.026), 0, tau);
    g.fill();
    if (index === 0) {
      g.shadowBlur = 0;
      g.fillStyle = "#fff";
      g.beginPath();
      g.arc(x, y, Math.max(1, r * 0.013), 0, tau);
      g.fill();
    }
    g.shadowBlur = 0;
  }
  g.restore();
}

function HoverSummary({
  item,
  items,
  playhead,
  right,
}: {
  item: Body;
  items: Body[];
  playhead: number;
  right: boolean;
}) {
  const { s, issues } = item;
  const children = items.filter((i) => i.parent === item.id);
  const parent = items.find((i) => i.id === item.parent);
  const age = Math.max(
    0,
    Math.floor(playhead + delay - (s.runStarted ?? s.started)),
  );
  const pct = windowShare(s);
  const fmt = (v: number | undefined | null) =>
    v == null ? "Unavailable" : v.toLocaleString("en-US");
  const total = s.measured ? s.tokens : null;
  const currentRate = sessionRate(s, item.samples, playhead + delay);
  const rate =
    currentRate == null ? "Unavailable" : currentRate.toFixed(1) + " t/s";
  return (
    <section
      className={"orb-info " + (right ? "east" : "west")}
      role="tooltip"
      id="orb-info"
      style={{ "--tone": hue(item.hue, 77) } as CSSProperties}
    >
      <div className="orb-label">
        {s.agent} · {s.model ?? "Model unknown"} · {s.source}
      </div>
      <h3>{item.summary || nameOf(s.path)}</h3>
      {(s.summary?.trim() || issues.length > 0) && (
        <div className="orb-project">
          {nameOf(s.path)}
          {s.branch && " / " + s.branch}
        </div>
      )}
      <dl>
        <dt>Current run</dt>
        <dd>
          {durationText(age)}
          {age >= 60 ? " " + (age % 60) + "s" : ""}
        </dd>
        {s.runStarted && s.runStarted > s.started + 1 && (
          <>
            <dt>Conversation age</dt>
            <dd>{durationText(playhead + delay - s.started)}</dd>
          </>
        )}
        {pct != null && (
          <>
            <dt>Context estimate</dt>
            <dd>{(pct * 100).toFixed(1)}%</dd>
          </>
        )}
        {s.contextTokens != null && (
          <>
            <dt>
              {s.contextWindow ? "Last request / limit" : "Last request tokens"}
            </dt>
            <dd>
              {fmt(s.contextTokens)}
              {s.contextWindow ? " / " + fmt(s.contextWindow) : ""}
            </dd>
          </>
        )}
        <dt>Total tokens</dt>
        <dd>{fmt(total)}</dd>
        <dt>Cache reads</dt>
        <dd>{fmt(s.cacheReadTokens)}</dd>
        <dt>Session rate · 30s</dt>
        <dd>{rate}</dd>
        {s.parentId && (
          <>
            <dt>Parent</dt>
            <dd>{parent?.s.model ?? s.parentId.slice(0, 12)}</dd>
          </>
        )}
        {issues.length > 0 && (
          <>
            <dt>Active tickets</dt>
            <dd>
              {ticketPulse(issues).count} of {issues.length}
            </dd>
          </>
        )}
        {children.length > 0 && (
          <>
            <dt>Open subagents</dt>
            <dd>{children.length}</dd>
          </>
        )}
      </dl>
      {s.attention && <strong>{s.attention}</strong>}
      {issues.slice(0, 3).map(({ id, stage, title, status }, i) => (
        <div className="orb-ticket" key={id}>
          <strong style={{ color: stageColor[stage] }}>
            CB-{id} · {status ?? stage}
            {status && stage !== status ? " / " + stage : ""}
            {!i ? " · Primary" : ""}
          </strong>
          <div>{title}</div>
        </div>
      ))}
      {issues.length > 3 && (
        <small>Open for {issues.length - 3} more linked tickets</small>
      )}
    </section>
  );
}
