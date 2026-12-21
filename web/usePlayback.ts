import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { delay, frameCounter } from "./playback";

export function usePlayback(
  serverTime: number,
  read: (second: number) => number,
  selection: string,
) {
  const [playhead, setPlayhead] = useState(serverTime - delay);
  const anchor = useRef({ time: serverTime, at: performance.now() });
  const [reading, setReading] = useState(() => read(playhead));
  const reader = useRef(read);
  const interpolate = useRef(frameCounter());
  useLayoutEffect(() => {
    reader.current = read;
  }, [read]);
  useLayoutEffect(() => {
    interpolate.current = frameCounter();
    // Seed the first paint from the HTTP snapshot, including fractional seconds.
    // The hub can still be negotiating or completely offline at this point.
    const value = interpolate.current(playhead, reader.current);
    setReading(value);
  }, [selection]);
  useEffect(() => {
    anchor.current = { time: serverTime, at: performance.now() };
  }, [serverTime]);
  useEffect(() => {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0,
      lastPaint = -Infinity,
      last = performance.now(),
      time = anchor.current.time;
    function render(ms: number) {
      frame = requestAnimationFrame(render);
      if (document.hidden || (reduced.matches && ms - lastPaint < 1000)) return;
      const elapsed = Math.max(0, ms - last) / 1000;
      last = ms;
      const { time: observed, at } = anchor.current;
      const target = observed + (ms - at) / 1000;
      // Avoid rewinding the timeline when an integer server timestamp arrives.
      const drift = target - time - elapsed;
      time =
        Math.abs(drift) > 5
          ? target
          : time + elapsed * (1 + Math.max(-0.1, Math.min(0.1, drift * 0.2)));
      const cursor = time - delay;
      if (ms - lastPaint >= 33) {
        setReading(interpolate.current(cursor, reader.current));
        lastPaint = ms;
        setPlayhead(cursor);
      }
    }
    frame = requestAnimationFrame(render);
    return () => cancelAnimationFrame(frame);
  }, []);
  return { playhead, reading };
}
