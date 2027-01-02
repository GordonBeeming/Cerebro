import { useEffect, useState, useMemo, useRef } from "react";
import { currentAttention, isQuiet } from "./presence";
import {
  Plus,
  Copy,
  Trash2,
  EyeOff,
  Play,
  Pause,
  Link2,
  RotateCcw,
  ChevronRight,
  Orbit,
} from "lucide-react";
import { agents, stages } from "./data";
import { signature, stageColor } from "./sessionModel";
import {
  body,
  initialScene,
  loadScene,
  snapshot,
  sessionId,
  models,
  attention,
  limit,
  type Body,
  type Scene,
} from "./studioScene";
import Chart from "./Chart";
import { StudioClock } from "./studioClock";
import "./studio.css";

const storage = "cerebro:studio:1";
function restore() {
  if (location.hash) {
    try {
      return {
        scene: loadScene(decodeURIComponent(location.hash.slice(1))),
        shared: true,
      };
    } catch {
      /* An invalid link must not replace the local scene. */
    }
  }
  try {
    const saved = localStorage.getItem(storage);
    if (saved) return { scene: loadScene(saved), shared: false };
  } catch {
    /* Storage may be disabled. */
  }
  return { scene: initialScene(), shared: false };
}
function NumberField({
  label,
  value,
  max,
  change,
  min = 0,
  step = 1,
}: {
  label: string;
  value: number;
  max: number;
  change: (n: number) => void;
  min?: number;
  step?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label>
      {label}
      <input
        aria-label={label}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const n = e.target.valueAsNumber;
          if (draft !== null && Number.isFinite(n))
            change(Math.min(max, Math.max(min, Math.round(n))));
          setDraft(null);
        }}
      />
    </label>
  );
}
function Pick({
  label,
  value,
  items,
  change,
}: {
  label: string;
  value: string;
  items: string[];
  change: (value: string) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => change(e.target.value)}>
        {items.map((i) => (
          <option key={i} value={i}>
            {i || "None"}
          </option>
        ))}
      </select>
    </label>
  );
}
const rangeEnd = (frame: number) => Math.max(120, Math.ceil(frame / 120) * 120);
const named = (b: Body) => b.model.replace(/^gpt-[\d.]+-|^claude-/, "");
export default function Studio() {
  const [initial] = useState(restore);
  const [scene, set] = useState<Scene>(initial.scene);
  const shared = useRef(initial.shared);
  useEffect(() => {
    const load = () => {
      const next = restore();
      shared.current = next.shared;
      play(false);
      seek(next.scene.frame);
      setDuration(rangeEnd(next.scene.frame));
      set(next.scene);
      select(next.scene.bodies[0]?.id ?? 0);
      hide(false);
      show("Session");
      if (location.hash && !next.shared)
        notify("Invalid link. Local scene restored.");
    };
    window.addEventListener("hashchange", load);
    return () => window.removeEventListener("hashchange", load);
  }, []);
  useEffect(() => {
    document.title = "Cerebro · Scene studio";
  }, []);
  const [selected, select] = useState(scene.bodies[0]?.id ?? 0);
  const [hidden, hide] = useState(false);
  const [playing, play] = useState(false);
  const [message, notify] = useState("");
  const [tab, show] = useState("Session");
  const [frame, seek] = useState(scene.frame);
  const [duration, setDuration] = useState(() => rangeEnd(scene.frame));
  useEffect(() => {
    if (frame > duration) setDuration(rangeEnd(frame));
  }, [frame, duration]);
  const elapsed = useRef(frame);
  elapsed.current = frame;
  const value = scene.bodies.find((b) => b.id === selected) ?? scene.bodies[0];
  const parent = value && scene.bodies.find((b) => b.id === value.parent);
  const groups = scene.bodies.filter((b) => !b.parent);
  const disabled = scene.bodies.length >= limit;
  const second = Math.floor(frame);
  const data = useMemo(() => snapshot(scene, second), [scene, second]);
  const renderState = useMemo(
    () => ({
      ...data,
      now: data.now + frame - second,
      snapshotAtMs: (data.now + frame - second) * 1000,
    }),
    [data, frame, second],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide(false);
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return;
      if (e.key.toLowerCase() === "h") hide((v) => !v);
    };
    const save = () => {
      // Opening a shared scene must never overwrite the local composition.
      if (shared.current) return;
      try {
        localStorage.setItem(
          storage,
          JSON.stringify({ ...scene, frame: elapsed.current }),
        );
      } catch {
        notify("Browser storage unavailable");
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pagehide", save);
    // Frame changes are deferred during playback, scene edits are not.
    save();
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pagehide", save);
    };
  }, [scene, playing, playing ? null : frame]);
  useEffect(() => {
    if (!playing) return;
    let handle = 0,
      last = performance.now();
    const draw = (ms: number) => {
      if (ms - last >= 32) {
        const dt = Math.min(0.1, (ms - last) / 1000);
        last = ms;
        seek((n) => (n + dt) % 3600);
      }
      handle = requestAnimationFrame(draw);
    };
    handle = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(handle);
  }, [playing]);
  useEffect(() => {
    if (!message) return;
    const id = window.setTimeout(() => notify(""), 3500);
    return () => clearTimeout(id);
  }, [message]);
  function edit(patch: Partial<Body>) {
    if (!value) return;
    set({
      ...scene,
      bodies: scene.bodies.map((b) => {
        if (b.id === value.id) return { ...b, ...patch };
        if (b.parent === value.id && (patch.agent || patch.source))
          return {
            ...b,
            agent: patch.agent ?? b.agent,
            model: patch.agent ? models[patch.agent][0] : b.model,
            source: patch.source ?? b.source,
          };
        return b;
      }),
    });
  }
  function add(host: Body | null, clone?: Body) {
    if (disabled) return;
    const id = Math.max(0, ...scene.bodies.map((b) => b.id)) + 1;
    const fresh = body(id, host);
    const next = clone
      ? {
          ...clone,
          id,
          seed: fresh.seed,
          manual: false,
          title: clone.title.slice(0, 115) + " copy",
          issues: clone.issues.map((issue) => ({ ...issue })),
        }
      : fresh;
    set({ ...scene, bodies: [...scene.bodies, next] });
    select(id);
    show("Session");
  }
  function remove() {
    if (!value) return;
    const bodies = scene.bodies.filter(
      (b) => b.id !== value.id && b.parent !== value.id,
    );
    set({ ...scene, bodies });
    select(parent?.id ?? bodies[0]?.id ?? 0);
  }
  async function share() {
    const url = new URL(location.href);
    url.hash = encodeURIComponent(JSON.stringify({ ...scene, frame }));
    try {
      await navigator.clipboard.writeText(url.href);
      notify("Scene link copied");
    } catch {
      window.prompt("Copy the scene link", url.href);
    }
  }
  const row = (b: Body) => {
    const s = data.sessions.find((s) => s.session === sessionId(b));
    if (!s) return null;
    return (
      <button
        className="st-session"
        key={b.id}
        aria-pressed={b.id === value?.id}
        onClick={() => select(b.id)}
      >
        {b.parent && <ChevronRight />}
        <i style={{ background: "hsl(" + signature(s).hue + " 95% 72%)" }} />
        <span>
          {named(b)} · {b.id}
        </span>
        <small>
          {b.ended
            ? "Ended"
            : currentAttention(s, data.now)
              ? "Attention"
              : isQuiet(s, data.now)
                ? "Idle"
                : b.age >= 3600
                  ? +(b.age / 3600).toFixed(1) + " h"
                  : b.age >= 60
                    ? Math.floor(b.age / 60) + " m"
                    : b.age + " s"}
        </small>
      </button>
    );
  };
  return (
    <div
      className={
        "studio" + (hidden ? " st-hide" : "") + (playing ? "" : " st-paused")
      }
    >
      <section
        className={"st-preview" + (!scene.chart ? " immersive" : "")}
        onClick={(e) => {
          if (hidden) {
            e.stopPropagation();
            hide(false);
          }
        }}
      >
        <StudioClock.Provider value={frame}>
          <Chart
            state={renderState}
            path=""
            immersive={!scene.chart}
            open={(s) => {
              const match = scene.bodies.find(
                (b) => sessionId(b) === s.session,
              );
              if (match) select(match.id);
              show("Session");
            }}
          />
        </StudioClock.Provider>
        {!hidden && (
          <div className="st-tool">
            <b>CEREBRO</b>
            <span>STUDIO</span>
            <button
              title="Copy scene link"
              aria-label="Copy scene link"
              onClick={share}
            >
              <Link2 />
            </button>
            <button
              title="Hide controls (H). Tap to return."
              onClick={() => hide(true)}
            >
              <EyeOff />
              Preview
            </button>
          </div>
        )}
        {message && !hidden && <output>{message}</output>}
      </section>
      {!hidden && (
        <aside className="st-panel">
          <header>
            <div className="st-line">
              <h1>
                <Orbit />
                Scene
              </h1>
              <small>Simulated · {shared.current ? "shared" : "local"}</small>
              <button
                title="Reset scene"
                aria-label="Reset scene"
                onClick={() => {
                  if (confirm("Restore the example scene?")) {
                    set(initialScene());
                    play(false);
                    seek(0);
                    setDuration(rangeEnd(0));
                    select(1);
                    show("Session");
                  }
                }}
              >
                <RotateCcw />
              </button>
            </div>
            <div className="st-line">
              <button
                className="st-main"
                aria-label={playing ? "Pause" : "Play"}
                onClick={() => play(!playing)}
              >
                {playing ? <Pause /> : <Play />}
              </button>
              <input
                aria-label="Animation frame"
                type="range"
                min="0"
                max={duration}
                step=".05"
                value={frame}
                onChange={(e) => {
                  play(false);
                  seek(e.target.valueAsNumber);
                }}
              />
              <small>{frame.toFixed(2)}s</small>
            </div>
            <div className="st-line st-flags">
              <label>
                <input
                  type="checkbox"
                  checked={scene.chart}
                  onChange={() => set({ ...scene, chart: !scene.chart })}
                />
                Chart
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={scene.cache}
                  disabled={!scene.chart}
                  onChange={() => set({ ...scene, cache: !scene.cache })}
                />
                Cache
              </label>
              <button
                disabled={disabled}
                aria-label="Add session"
                onClick={() => add(null)}
              >
                <Plus />
                Session
              </button>
            </div>
          </header>
          <div className="st-list">
            {groups.map((g) => (
              <div key={g.id}>
                {row(g)}
                {scene.bodies.filter((b) => b.parent === g.id).map(row)}
              </div>
            ))}
            {!value && <p>Add a session to start composing.</p>}
          </div>
          {value && (
            <>
              <div className="st-actions st-line">
                <button
                  disabled={disabled}
                  aria-label="Add subagent"
                  onClick={() => add(parent ?? value)}
                >
                  <Plus />
                  Subagent
                </button>
                <button
                  disabled={disabled}
                  aria-label="Duplicate selected session"
                  title="Duplicate selected session"
                  onClick={() => add(parent ?? null, value)}
                >
                  <Copy />
                </button>
                <button
                  aria-label="Remove selected session"
                  title="Remove selected session and its children"
                  onClick={remove}
                >
                  <Trash2 />
                </button>
              </div>
              <nav>
                {["Session", "Usage", "Tickets", "Guide"].map((t) => (
                  <button
                    key={t}
                    aria-pressed={tab === t}
                    onClick={() => show(t)}
                  >
                    {t}
                  </button>
                ))}
              </nav>
              <div className="st-editor" key={value.id + tab}>
                {tab === "Session" && (
                  <>
                    <div className="st-fields">
                      {parent ? (
                        <label>
                          Parent
                          <select
                            value={parent.id}
                            onChange={(e) => {
                              const host = groups.find(
                                (g) => g.id === +e.target.value,
                              );
                              if (host)
                                edit({
                                  parent: host.id,
                                  agent: host.agent,
                                  source: host.source,
                                  model: host.model,
                                });
                            }}
                          >
                            {groups.map((g) => (
                              <option value={g.id} key={g.id}>
                                {named(g)} · {g.id}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <Pick
                          label="Agent"
                          items={agents}
                          value={value.agent}
                          change={(agent) =>
                            edit({ agent, model: models[agent][0] })
                          }
                        />
                      )}
                      {parent ? (
                        <small>
                          {parent.agent} · {parent.source}
                        </small>
                      ) : (
                        <Pick
                          label="Source"
                          items={["Local", "Cloud"]}
                          value={value.source}
                          change={(source) => edit({ source })}
                        />
                      )}
                    </div>
                    <label>
                      Model
                      <input
                        list="st-models"
                        value={value.model}
                        maxLength={120}
                        onChange={(e) => edit({ model: e.target.value })}
                        onFocus={(e) => e.target.select()}
                      />
                    </label>
                    <datalist id="st-models">
                      {models[value.agent].map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </datalist>
                    <div className="st-fields">
                      <NumberField
                        label="Hours"
                        max={2700}
                        value={Math.floor(value.age / 3600)}
                        change={(n) =>
                          edit({ age: n * 3600 + (value.age % 3600) })
                        }
                      />
                      <NumberField
                        label="Minutes"
                        max={59}
                        value={Math.floor(value.age / 60) % 60}
                        change={(n) =>
                          edit({
                            age:
                              Math.floor(value.age / 3600) * 3600 +
                              n * 60 +
                              (value.age % 60),
                          })
                        }
                      />
                      <NumberField
                        label="Seconds"
                        max={59}
                        value={value.age % 60}
                        change={(n) =>
                          edit({ age: value.age - (value.age % 60) + n })
                        }
                      />
                      <NumberField
                        label="Quiet for (s)"
                        max={3600}
                        value={value.since}
                        change={(since) => edit({ since })}
                      />
                    </div>
                    <Pick
                      label="Attention"
                      items={attention}
                      value={value.alert}
                      change={(alert) => edit({ alert })}
                    />
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={value.ended}
                        onChange={() => edit({ ended: !value.ended })}
                      />
                      Session ended
                    </label>
                    <label>
                      Identity seed
                      <input
                        value={value.seed}
                        maxLength={70}
                        onChange={(e) => edit({ seed: e.target.value })}
                      />
                    </label>
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={value.manual}
                        onChange={() => edit({ manual: !value.manual })}
                      />
                      Pin position
                    </label>
                    {value.manual && (
                      <div className="st-fields">
                        <NumberField
                          label="X (%)"
                          value={value.x}
                          max={100}
                          change={(x) => edit({ x })}
                        />
                        <NumberField
                          label="Y (%)"
                          value={value.y}
                          max={100}
                          change={(y) => edit({ y })}
                        />
                      </div>
                    )}
                    <label>
                      Summary
                      <input
                        maxLength={120}
                        value={value.title}
                        onChange={(e) => edit({ title: e.target.value })}
                      />
                    </label>
                    <div className="st-fields">
                      <label>
                        Project
                        <input
                          maxLength={120}
                          value={value.project}
                          onChange={(e) => edit({ project: e.target.value })}
                        />
                      </label>
                      <label>
                        Branch
                        <input
                          maxLength={120}
                          value={value.branch}
                          onChange={(e) => edit({ branch: e.target.value })}
                        />
                      </label>
                    </div>
                  </>
                )}
                {tab === "Usage" && (
                  <>
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={value.measured}
                        onChange={() => edit({ measured: !value.measured })}
                      />
                      Usage available
                    </label>
                    <label>
                      Context ·{" "}
                      {value.window
                        ? Math.round((value.context / value.window) * 100) + "%"
                        : "unknown"}
                      <input
                        aria-label="Context percent"
                        type="range"
                        min={0}
                        max={value.window}
                        value={value.context}
                        onChange={(e) =>
                          edit({ context: e.target.valueAsNumber })
                        }
                      />
                    </label>
                    <div className="st-fields">
                      <NumberField
                        label="Last request"
                        max={value.window}
                        value={value.context}
                        change={(context) => edit({ context })}
                      />
                      <NumberField
                        label="Window"
                        max={1e7}
                        value={value.window}
                        change={(n) =>
                          edit({
                            window: n,
                            context: Math.min(n, value.context),
                          })
                        }
                      />
                      <NumberField
                        label="Total tokens"
                        max={1e11}
                        value={value.tokens}
                        change={(tokens) =>
                          edit({ tokens, cache: Math.min(tokens, value.cache) })
                        }
                      />
                      <NumberField
                        label="Cache reads"
                        max={value.tokens}
                        value={value.cache}
                        change={(cache) => edit({ cache })}
                      />
                      <NumberField
                        label="Fresh t/s"
                        max={1e6}
                        value={value.rate}
                        change={(rate) => edit({ rate })}
                      />
                      <NumberField
                        label="Cached t/s"
                        max={1e6}
                        value={value.reads}
                        change={(reads) => edit({ reads })}
                      />
                      <NumberField
                        label="Report every (s)"
                        min={1}
                        max={60}
                        value={value.interval}
                        change={(interval) => edit({ interval })}
                      />
                      <NumberField
                        label="Variation (%)"
                        max={100}
                        value={value.variation}
                        change={(variation) => edit({ variation })}
                      />
                    </div>
                    <p>
                      Rates are simulated averages. Variation shapes the trace.
                      Set the window to zero to hide the context arc.
                    </p>
                  </>
                )}
                {tab === "Tickets" && (
                  <>
                    <NumberField
                      label="Linked tickets"
                      max={32}
                      value={value.issues.length}
                      change={(n) =>
                        edit({
                          issues: Array.from(
                            { length: n },
                            (_, i) =>
                              value.issues[i] ?? {
                                title: "Task " + (i + 1),
                                stage: "Building",
                              },
                          ),
                        })
                      }
                    />
                    {value.issues.map((issue, index) => (
                      <div key={index} className="st-ticket">
                        <label>
                          {index === 0
                            ? "Primary ticket"
                            : "Ticket " + (index + 1)}
                          <input
                            maxLength={120}
                            value={issue.title}
                            onChange={(e) =>
                              edit({
                                issues: value.issues.map((old, i) =>
                                  i === index
                                    ? { ...old, title: e.target.value }
                                    : old,
                                ),
                              })
                            }
                          />
                        </label>
                        <Pick
                          label="Stage"
                          items={stages}
                          value={issue.stage}
                          change={(stage) =>
                            edit({
                              issues: value.issues.map((old, i) =>
                                i === index ? { ...old, stage } : old,
                              ),
                            })
                          }
                        />
                      </div>
                    ))}
                    <p>
                      Each ticket adds a trail. Building and merging increase
                      the heartbeat. The primary ticket has a white centre.
                    </p>
                  </>
                )}
                {tab === "Guide" && (
                  <>
                    <h2>Reading the scene</h2>
                    <p>
                      Shape and colour identify the model. Identity sets the
                      folds and starting angle. Provider colour outlines the
                      dial. Cloud reverses the spin.
                    </p>
                    <p>
                      Body size follows gross token bands at 10K, 50K, 250K, 1M,
                      5M and 20M. Fresh token rate drives spin and glow.
                      Individual reports trigger sparks and leave marks for one
                      minute.
                    </p>
                    <p>
                      The outer hand shows minutes and the lights count full
                      hours, up to 24. The inner arc shows context usage.
                    </p>
                    <p>
                      Subagents begin as rings. At one minute a smaller body
                      emerges. Children inherit the parent’s agent and source.
                    </p>
                    <p>
                      After 60 quiet seconds the session retires. A request for
                      your input expires after five minutes. An ended session
                      leaves the field.
                    </p>
                    {stages.map((stage) => (
                      <small key={stage} style={{ color: stageColor[stage] }}>
                        ● {stage}
                      </small>
                    ))}
                    <p>
                      Hover or tap the burn reading for model weights. Use
                      Preview for screenshots. Tap the canvas or press H to
                      return.
                    </p>
                    <p>
                      Edits stay on this device. A copied link contains every
                      scene setting, including titles. Use example data only.
                    </p>
                  </>
                )}
              </div>
            </>
          )}
        </aside>
      )}
    </div>
  );
}
