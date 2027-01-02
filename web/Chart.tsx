import {
  delay,
  rateSeconds,
  softenCrowded,
  ribbon,
  historyTrace,
  perSecond,
  modelRates,
  plotWindow,
  windowMinutes,
} from "./playback";

import { usePlayback } from "./usePlayback";
import { useStudioClock } from "./studioClock";
import { useState, useMemo, useRef, useLayoutEffect } from "react";
import Orbs from "./Orbs";
import { identity } from "./sessionModel";
import { currentAttention } from "./presence";
import Synapses from "./Synapses";

import {
  agents,
  ticketIds,
  sessionSummary,
  mapping,
  clock,
  type Session,
  type State,
} from "./data";
import "./observatory.css";
import "./rate.css";

type Props = {
  state: State;
  immersive?: boolean;
  path: string;

  open: (s: Session) => void;
};
const seconds = (t: number) =>
  clock(t) + ":" + String(Math.floor(t) % 60).padStart(2, "0");

const precise = (value: number) =>
  value > 0 && value < 0.01 ? "<0.01" : value.toFixed(2);

export default function Chart({ state, path, open, immersive = false }: Props) {
  const element = useRef<HTMLElement>(null);
  const [{ width, height }, resize] = useState(() => ({
    width: innerWidth,
    height: innerHeight,
  }));
  useLayoutEffect(() => {
    const el = element.current;
    if (!el) return;
    const measure = () =>
      resize({ width: el.clientWidth, height: el.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  const [cursor, point] = useState<number | null>(null);
  const [exact, showExact] = useState(false);
  const [dismissed, dismiss] = useState(false);

  const { counters, channels, samples, cacheRates } = useMemo(() => {
    const ids = new Set(
      state.tickets.filter((t) => t.path === path).map((t) => t.id),
    );
    function visible(s: { ticket: number | null; path: string }) {
      return !path || (s.ticket ? ids.has(s.ticket) : s.path === path);
    }
    const samples = state.samples.filter(visible);
    const counters = modelRates(samples);
    const recent = new Map<string, State["recent"]>();
    for (const sample of state.recent ?? []) {
      const key = identity(sample);
      const rows = recent.get(key) ?? [];
      rows.push(sample);
      recent.set(key, rows);
    }
    const tickets = new Map(state.tickets.map((t) => [t.id, t]));
    const stages = new Map(
      state.tickets.map((t) => [
        t.id,
        mapping(state, t.path)[t.status] ?? t.status,
      ]),
    );
    const channels = state.sessions
      .filter(visible)
      .filter((s) => !s.ended)
      .map((s) => {
        const rows = recent.get(identity(s)) ?? [];
        return {
          s,
          rows,
          summary: sessionSummary(state, s),
          issues: ticketIds(state, s).map((id) => ({
            title: tickets.get(id)?.title,
            status: tickets.get(id)?.status,
            id,
            stage: stages.get(id) ?? "New",
          })),
        };
      });
    return {
      counters,
      channels,
      samples,
      cacheRates: state.showCacheReads
        ? perSecond(
            agents,
            samples.map((s) => ({ ...s, fresh: s.cache })),
          )
        : [],
    };
  }, [
    state.sessions,
    state.tickets,
    state.links,
    state.projects,
    state.samples,
    state.recent,
    state.showCacheReads,
    path,
  ]);
  const read = (t: number) =>
    counters.reduce((sum, rate) => sum + rate.weight * rate.raw(t), 0);
  const studio = useStudioClock() !== null;
  const { playhead, reading } = usePlayback(
    studio || state.snapshotAtMs === undefined
      ? state.now
      : state.snapshotAtMs / 1000,
    read,
    path,
  );
  const portrait = width < height;
  const now = Math.floor(playhead + delay);
  const liveChannels = useMemo(
    () =>
      channels.map((channel) =>
        currentAttention(channel.s, now) === channel.s.attention
          ? channel
          : { ...channel, s: { ...channel.s, attention: null } },
      ),
    [channels, now],
  );
  const attention = liveChannels
    .filter(({ s }) => s.attention)
    .sort(
      (a, b) =>
        Number(b.s.attention === "Waiting on you") -
          Number(a.s.attention === "Waiting on you") ||
        (a.s.attentionSince ?? 0) - (b.s.attentionSince ?? 0),
    );
  const [notice, cycle] = useState(0);
  const waiting = attention[notice % Math.max(1, attention.length)]?.s;

  const breadth = width;
  const { start, position, timeAt } = plotWindow(
    playhead,
    windowMinutes(breadth),
  );
  const { ticks, values, peak, crest } = historyTrace(start, playhead, read);
  const historic = cursor !== null && cursor >= start && cursor < playhead;
  const stamp = historic ? cursor : playhead;
  const volume = read(stamp);
  const scale = Math.max(peak, 1);
  const x = (f: number) => width * f;
  const cacheHeight = state.showCacheReads ? 38 : 0;
  const axis = height - 57;
  const baseline = axis - cacheHeight;
  const cacheAt = (t: number) => cacheRates.reduce((n, r) => n + r(t), 0);
  const cache = state.showCacheReads
    ? historyTrace(start, playhead, cacheAt)
    : null;
  const cacheX = cache?.ticks.map((t) => x(position(t))) ?? [];
  const cacheLine = cache
    ? ribbon(
        cacheX,
        softenCrowded(cacheX, cache.values).map(
          (v) => axis - 3 - (29 * v) / Math.max(cache.peak, 1),
        ),
      ).path
    : null;
  const amplitude = height * (portrait ? 0.16 : 0.185);
  const y = (rate: number) => baseline - (amplitude * rate) / scale;
  const xs = ticks.map((t) => x(position(t)));
  const { path: d, heightAt } = ribbon(xs, softenCrowded(xs, values).map(y));
  const hit = (clientX: number) => {
    const t = timeAt(clientX / width);
    point(
      crest !== null && Math.abs(x(position(crest)) - clientX) < 7 ? crest : t,
    );
  };
  const period = samples.filter(
    (r) => r.second > stamp - rateSeconds && r.second <= stamp + delay,
  );
  const unknown = period.some((r) => r.fresh == null);
  const unavailable = unknown && !period.some((r) => r.fresh != null);
  const shown = historic ? volume : reading;
  const rawRate = counters.reduce((sum, rate) => sum + rate.raw(stamp), 0);
  const breakdown = counters.flatMap(({ model, weight, fallback, raw }) => {
    const value = raw(stamp);
    return value > 0
      ? [
          model +
            " · " +
            precise(value) +
            " t/s × " +
            weight +
            " = " +
            precise(weight * value) +
            " BU/s" +
            (fallback ? " (estimated)" : ""),
        ]
      : [];
  });
  const label =
    seconds(stamp) +
    " AEST · " +
    (unavailable
      ? "Cache breakdown unavailable"
      : precise(shown) +
        " burn units per second · " +
        precise(rawRate) +
        " raw tokens per second · excluding cache reads · " +
        rateSeconds +
        "-second average · " +
        breakdown.join(" · ") +
        (unknown ? " · partial coverage" : ""));
  const compact = unavailable
    ? "—"
    : shown < 1 && shown > 0
      ? precise(shown)
      : shown.toLocaleString("en-US", {
          maximumFractionDigits: 1,
          minimumFractionDigits: shown ? 1 : 0,
        });
  return (
    <section
      className="observatory"
      ref={element}
      aria-label="Cerebro live activity"
    >
      <Synapses power={0} />
      <Orbs
        width={width}
        height={Math.max(
          100,
          (immersive ? height : baseline - amplitude) -
            Math.max(74, height * 0.105),
        )}
        channels={liveChannels}
        playhead={playhead}
        open={open}
      />
      {waiting && (
        <div className="summons" role="status">
          <button onClick={() => open(waiting)}>
            <span className="flare" /> {waiting.agent} · {waiting.attention}{" "}
            <span>↗</span>
          </button>
          {attention.length > 1 && (
            <button
              aria-label="Next attention request"
              onClick={() => cycle((n) => n + 1)}
            >
              {(notice % attention.length) + 1} / {attention.length}
            </button>
          )}
        </div>
      )}
      <div className="reading">
        {cacheLine && (
          <span
            className="cache-value"
            title="Cache reads per second · independent scale"
          >
            Cache{" "}
            {cacheAt(stamp).toLocaleString("en-US", {
              maximumFractionDigits: 0,
            })}
            /s
          </span>
        )}
        {historic && <span>{seconds(stamp)} AEST</span>}
        <button
          className="rate"
          data-rate={shown}
          data-dismissed={dismissed}
          onPointerEnter={() => dismiss(false)}
          onFocus={() => dismiss(false)}
          aria-label={label}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              showExact(false);
              dismiss(true);
              e.currentTarget.blur();
            }
          }}
          onBlur={() => showExact(false)}
          aria-expanded={exact}
          onClick={() => showExact(!exact)}
        >
          <span aria-hidden="true">
            {(historic || exact) && !unavailable
              ? precise(shown) + " BU/s"
              : compact + (unavailable ? "" : " BU/s")}
          </span>
          <span className="burn-detail" aria-hidden="true">
            {unavailable ? (
              "Cache breakdown unavailable"
            ) : (
              <>
                <strong>
                  {precise(volume)} BU/s · {precise(rawRate)} raw t/s
                </strong>
                {breakdown.map((line, i) => (
                  <span key={i}>{line}</span>
                ))}
                <span>Burn units are relative to Sonnet at 1×.</span>
                <span>
                  {rateSeconds}s average · excludes cache reads
                  {unknown ? " · Some reports lack cache data" : ""}
                </span>
              </>
            )}
          </span>
        </button>
      </div>
      <svg
        className="wake"
        viewBox={"0 0 " + width + " " + height}
        aria-hidden="true"
      >
        <defs>
          <linearGradient
            id="hues"
            gradientUnits="userSpaceOnUse"
            x1="0"
            x2={width}
          >
            <stop stopColor="#967fff" />
            <stop offset=".45" stopColor="#629dff" />
            <stop offset=".8" stopColor="#3adcff" />
            <stop offset="1" stopColor="#8effed" />
          </linearGradient>
          <path id="edge" d={d} />
          <linearGradient
            id="fade"
            x2="0"
            y2="1"
            gradientUnits="objectBoundingBox"
          >
            <stop stopColor="#36d7fb" stopOpacity=".22" />
            <stop offset="1" stopColor="#4077fe" stopOpacity=".012" />
          </linearGradient>
        </defs>
        {cacheLine && (
          <path
            d={cacheLine}
            className="cache-line"
            stroke="#bf9bff"
            strokeWidth="1.35"
            fill="none"
          />
        )}
        <path
          className="baseline"
          d={"M0 " + baseline + "H" + width}
          stroke="#75b5de"
          opacity=".2"
        />
        <path d={d + "V" + baseline + "H0Z"} fill="url(#fade)" />
        {peak > 0 &&
          Array.from({ length: 12 }, (_, i) => {
            const level = (i + 1) / 13;
            return (
              <use
                key={i}
                href="#edge"
                transform={
                  "translate(0 " +
                  baseline * level +
                  ") scale(1 " +
                  (1 - level) +
                  ")"
                }
                stroke="url(#hues)"
                opacity={0.32 * (1 - level)}
                fill="none"
                strokeWidth=".85"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        <use
          href="#edge"
          stroke="url(#hues)"
          strokeWidth={peak ? 1.95 : 1}
          opacity={peak ? 1 : 0.36}
          className="rim"
          fill="none"
        />
        {Array.from(
          { length: Math.ceil((playhead - start) / 2) + 1 },
          (_, i) => {
            const t = Math.floor(playhead / 2) * 2 - i * 2;
            const px = x(position(t));
            if (px < 0) return null;
            const major = t % 60 === 0;
            const spacing = x(position(t) - position(t - 10));
            const strength = Math.min(1, spacing / 72);
            const showLabel =
              (major &&
                (t % 120 === 0 || x(position(t) - position(t - 60)) > 67)) ||
              (t % 10 === 0 && spacing > 84);
            return (
              <g key={t} transform={"translate(" + px + " " + axis + ")"}>
                <path
                  d={"M0 5v" + (major ? 8 : t % 10 === 0 ? 5 : 2)}
                  stroke="#92e6ff"
                  opacity={
                    major ? 0.7 : (t % 10 === 0 ? 0.49 : 0.28) * strength
                  }
                />
                {showLabel && px > 31 && px < width - 31 && (
                  <text
                    textAnchor="middle"
                    y="26"
                    opacity={major ? 1 : Math.min(1, (spacing - 84) / 16)}
                  >
                    {seconds(t)}
                  </text>
                )}
              </g>
            );
          },
        )}
        {(historic || volume > 0) && (
          <circle
            className="tip"
            cx={x(position(stamp))}
            cy={historic ? heightAt(x(position(stamp))) : y(read(stamp))}
            r="2.8"
            fill="#a6faff"
          />
        )}
        {crest !== null && (
          <circle
            className="crest"
            data-peak={peak}
            data-second={crest}
            cx={x(position(crest))}
            cy={y(peak)}
            r="2.6"
            fill="#ffdf93"
          />
        )}
        <rect
          className="scrub"
          x="0"
          width={width}
          y={baseline - amplitude - 12}
          height={amplitude + 23 + cacheHeight}
          fill="transparent"
          onPointerMove={(e) => hit(e.clientX)}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            hit(e.clientX);
          }}
          onPointerLeave={() => point(null)}
          onPointerUp={(e) => {
            if (e.pointerType !== "mouse") point(null);
          }}
          onPointerCancel={() => point(null)}
        />
      </svg>
      <input
        type="range"
        className="time-key"
        aria-label="Inspect history"
        min={0}
        max={width}
        value={Math.round(x(position(stamp)))}
        aria-valuetext={label}
        onChange={(e) => point(timeAt(Number(e.target.value) / width))}
        onBlur={() => point(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape") point(null);
        }}
      />
    </section>
  );
}
