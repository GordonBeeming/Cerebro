import { useEffect, useLayoutEffect, useRef } from "react";
import { useStudioClock } from "./studioClock";

function field(width: number, height: number) {
  // Retain the sky's landmarks when the viewport changes orientation.
  let seed = 87317;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const count = Math.max(
    140,
    Math.min(920, Math.round((width * height) / 1800)),
  );
  const stars = Array.from({ length: count }, () => {
    const x = random(),
      y = random();
    const depth = random() ** 3;
    const edge = Math.hypot((x - 0.5) * 2, (y - 0.45) * 1.6);
    return {
      x: x * width,
      y: y * height,
      depth,
      phase: random() * Math.PI * 2,
      tint: x + random() * 0.5 > 0.83 ? "#baaeff" : "#7eeaff",
      alpha: (0.25 + random() * 0.62) * Math.min(1, edge ** 2 + 0.1),
      px: 0,
      py: 0,
      edge,
    };
  });
  const links: {
    from: (typeof stars)[number];
    to: (typeof stars)[number];
    strength: number;
  }[] = [];
  const reach = Math.min(164, width * 0.21);
  for (const [i, from] of stars.entries()) {
    if (from.edge < 0.78 || from.depth < 0.48) continue;
    let remaining = 3;
    for (let j = 0; j < i && remaining; j++) {
      const to = stars[j];
      if (to.edge < 0.65 || to.depth < 0.25) continue;
      const distance = Math.hypot(from.x - to.x, from.y - to.y);
      if (distance < reach) {
        links.push({ from, to, strength: 1 - distance / reach });
        remaining--;
      }
    }
  }
  return { stars, links };
}

export default function Synapses({ power }: { power: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const elapsed = useStudioClock();
  const studio = elapsed !== null;
  const studioTime = useRef(elapsed);
  const drawStudio = useRef<((time: number) => void) | null>(null);
  const activity = useRef(power);
  useLayoutEffect(() => {
    activity.current = Math.max(0, Math.min(1, power));
    studioTime.current = elapsed;
    if (elapsed !== null) drawStudio.current?.(elapsed);
  }, [elapsed, power]);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let w = 0,
      h = 0,
      frame = 0,
      last = -Infinity,
      sky = field(0, 0);
    function paint(g: CanvasRenderingContext2D, t: number) {
      g.clearRect(0, 0, w, h);
      for (const s of sky.stars) {
        s.px = s.x + (3 + 14 * s.depth) * Math.cos(t * 0.09 + s.phase);
        s.py = s.y + (4 + 17 * s.depth) * Math.sin(t * 0.12 + s.phase);
      }
      const energy = activity.current;
      g.strokeStyle = "#83cfff";
      g.lineWidth = 0.7;
      for (const { from, to, strength } of sky.links) {
        g.globalAlpha = 0.035 + strength * 0.21;
        g.beginPath();
        g.moveTo(from.px, from.py);
        g.lineTo(to.px, to.py);
        g.stroke();
        const progress = (t * 0.46 + from.phase + to.phase) % 6;
        if (energy > 0 && progress < 1 && !reduced.matches) {
          g.globalAlpha = Math.sin(progress * Math.PI) * energy * 0.88;
          g.fillStyle = "#c9f9ff";
          g.beginPath();
          g.arc(
            from.px + (to.px - from.px) * progress,
            from.py + (to.py - from.py) * progress,
            1.25,
            0,
            Math.PI * 2,
          );
          g.fill();
        }
      }
      for (const { px: x, py: y, phase, depth, tint, alpha } of sky.stars) {
        const light = 0.72 + 0.27 * Math.sin(phase + t * (0.65 + depth));
        const size = 0.4 + 0.78 * depth;
        if (depth > 0.93) {
          const r = 15 + 6 * light;
          const halo = g.createRadialGradient(x, y, 0, x, y, r);
          halo.addColorStop(0, tint + "bf");
          halo.addColorStop(0.22, tint + "36");
          halo.addColorStop(1, tint + "00");
          g.globalAlpha = alpha * light;
          g.fillStyle = halo;
          g.fillRect(x - r, y - r, r * 2, r * 2);
          if (depth > 0.982) {
            g.fillStyle = tint;
            g.fillRect(x - r * 0.55, y - 0.32, r * 1.1, 0.64);
            g.fillRect(x - 0.32, y - r * 0.3, 0.64, r * 0.6);
          }
        }
        g.globalAlpha = alpha * light;
        g.fillStyle = depth > 0.88 ? "#ebffff" : tint;
        g.beginPath();
        g.arc(x, y, size, 0, Math.PI * 2);
        g.fill();
      }
    }
    const loop = (time: number) => {
      if (document.hidden) return;
      if (time - last >= 70) {
        paint(ctx, time / 1000);
        last = time;
      }
      if (!reduced.matches) frame = requestAnimationFrame(loop);
    };
    if (studio)
      drawStudio.current = (time) => {
        if (w && h && !document.hidden) paint(ctx, time);
      };
    const reset = () => {
      cancelAnimationFrame(frame);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      if (!w || !h || document.hidden) return;
      const scale = Math.min(
        devicePixelRatio || 1,
        2,
        Math.sqrt(1500000 / (w * h)),
      );
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      sky = field(w, h);
      last = -Infinity;
      if (studioTime.current !== null) paint(ctx, studioTime.current);
      else loop(reduced.matches ? 0 : performance.now());
    };
    const observer = new ResizeObserver(reset);
    observer.observe(canvas);
    document.addEventListener("visibilitychange", reset);
    reduced.addEventListener("change", reset);
    return () => {
      drawStudio.current = null;
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", reset);
      reduced.removeEventListener("change", reset);
    };
  }, [studio]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
        zIndex: 0,
      }}
    />
  );
}
