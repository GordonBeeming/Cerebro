import { currentAttention, isQuiet } from "./presence";
import { apiFetch, signIn, signOut, token } from "./auth";
import { describe, sessionRate, durationText } from "./sessionModel";
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { createRoot } from "react-dom/client";
import { HubConnectionBuilder, LogLevel } from "@microsoft/signalr";
import {
  Plus,
  X,
  GitMerge,
  CircleDashed,
  CircleCheck,
  LoaderCircle,
  Folder,
  LogOut,
} from "lucide-react";
import "@fontsource-variable/space-grotesk";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "./style.css";
import Flow from "./Flow";
import Chart from "./Chart";
import Command from "./Command";
import {
  agents,
  colors,
  stages,
  clock,
  compact,
  nameOf,
  mapping,
  send,
  ticketIds,
  sessionSummary,
  type State,
  type Ticket,
  type Session,
} from "./data";

const stagesIcons = [CircleDashed, LoaderCircle, GitMerge, CircleCheck];
const date = (s: number) =>
  new Date(s * 1000).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    timeZone: "Australia/Brisbane",
  }) +
  " · " +
  clock(s) +
  " AEST";
const dot = (a: string) => (
  <i style={{ background: colors[agents.indexOf(a)] }} />
);
type Modal = "new" | "workflow" | Ticket | Session;
const sessionKey = (s: Pick<Session, "session" | "source" | "agent">) =>
  JSON.stringify([s.agent, s.source, s.session]);
function App() {
  const [data, set] = useState<State>(),
    [live, connect] = useState(false),
    [error, fail] = useState(""),
    [login, auth] = useState(false);
  const [view, go] = useState(0),
    [path, filter] = useState(""),
    [modal, open] = useState<Modal>(),
    [focus, expand] = useState(false),
    [search, find] = useState("");

  const [now, tick] = useState(0);
  const [savingDisplay, setSavingDisplay] = useState(false);
  const [displayError, setDisplayError] = useState("");
  const sessionTickets = useMemo(
    () => new Map(data?.sessions.map((s) => [s, ticketIds(data, s)])),
    [data],
  );
  useEffect(() => {
    const hub = new HubConnectionBuilder()
      .withUrl("/live", { accessTokenFactory: token })
      .configureLogging(LogLevel.Error)
      .withAutomaticReconnect()
      .build();
    let busy = false,
      again = false,
      connected = false;
    async function read() {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const r = await apiFetch("/api/v1/state", {
          signal: AbortSignal.timeout(7000),
        });
        if (r.status === 401 || r.status === 403) {
          if (r.status === 403)
            fail("This account does not have access to this workspace.");
          auth(true);
          set(undefined);
          return;
        }
        if (!r.ok) throw Error();
        const state: State = await r.json();
        set(state);
        tick(state.now);
        fail("");
        if (!connected) void start();
      } catch {
        fail("Can’t refresh Cerebro. Retrying automatically.");
      } finally {
        busy = false;
        if (again) {
          again = false;
          void read();
        }
      }
    }
    async function start() {
      connected = true;
      try {
        await hub.start();
        connect(true);
        void read();
      } catch {
        connected = false;
        connect(false);
      }
    }
    hub.on("changed", read);
    hub.onreconnecting(() => connect(false));
    hub.onreconnected(() => {
      connect(true);
      void read();
    });
    hub.onclose(() => {
      connect(false);
      connected = false;
    });
    void read();
    const poll = setInterval(read, 15000),
      timer = setInterval(() => tick((n) => n + 1), 1000);
    document.addEventListener("visibilitychange", read);
    return () => {
      clearInterval(poll);
      clearInterval(timer);
      void hub.stop();
      document.removeEventListener("visibilitychange", read);
    };
  }, []);
  if (login)
    return (
      <section className="panel signin">
        <h1>Cerebro</h1>
        <button
          className="primary"
          onClick={() =>
            void signIn().catch(() => fail("Sign-in failed. Try again."))
          }
        >
          Sign in with Auth0
        </button>
        {error && <p role="alert">{error}</p>}
        <button onClick={() => void signOut()}>Switch account</button>
      </section>
    );
  if (!data) return <p role="status">{error || "Connecting to Cerebro…"}</p>;
  const tickets = data.tickets.filter((t) => !path || t.path === path);
  const ids = new Set(tickets.map((t) => t.id));
  const inScope = (s: { ticket: number | null; path: string }) =>
    !path || (s.ticket ? ids.has(s.ticket) : s.path === path);
  const ticketTitles = new Map(data.tickets.map((t) => [t.id, t.title]));
  const sessions = data.sessions.filter(
    (s) => inScope(s) || sessionTickets.get(s)?.some((id) => ids.has(id)),
  );
  const projects = data.projects.filter((p) => p.path);
  function navigate(i: number, query = "") {
    if (i === 4) return open("workflow");
    if (i === 5) return open("new");
    if (i === 6) {
      go(0);
      expand((v) => !v);
      return;
    }
    go(i);
    find(query);
    expand(false);
  }
  const query = search.toLowerCase();
  async function toggleCacheReads(showCacheReads: boolean) {
    setSavingDisplay(true);
    setDisplayError("");
    try {
      await send({ kind: "display", key: crypto.randomUUID(), showCacheReads });
      const response = await apiFetch("/api/v1/state", {
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) throw Error("Couldn’t refresh the display setting.");
      set(await response.json());
    } catch (cause) {
      setDisplayError(
        cause instanceof Error
          ? cause.message
          : "Couldn’t save the display setting.",
      );
    } finally {
      setSavingDisplay(false);
    }
  }
  const matches = (...values: unknown[]) =>
    values.join(" ").toLowerCase().includes(query);
  const board = (
    <>
      <div className="row section">
        <h2>
          Work pipeline{" "}
          <small>
            {tickets.length} {tickets.length === 1 ? "ticket" : "tickets"}
          </small>
        </h2>
        <input
          placeholder="Find tickets"
          aria-label="Find tickets"
          value={search}
          onChange={(e) => find(e.target.value)}
        />
      </div>
      <div className="board">
        {stages.map((stage, i) => {
          const list = tickets.filter(
            (t) =>
              (mapping(data, t.path)[t.status] ?? t.status) === stage &&
              matches(t.id, t.title, t.path, t.status),
          );
          const Icon = stagesIcons[i];
          return (
            <section className={"lane stage" + i} key={stage}>
              <h3>
                <Icon />
                {stage}
                <span>{list.length}</span>
              </h3>
              {list.map((t) => {
                const linked = sessions.filter((s) =>
                  sessionTickets.get(s)?.includes(t.id),
                );
                const attributed = linked.filter((s) => s.ticket === t.id);
                return (
                  <button
                    className="panel card"
                    key={t.id}
                    onClick={() => open(t)}
                  >
                    <div className="row">
                      <code>CB-{t.id}</code>
                      <small>{nameOf(t.path)}</small>
                    </div>
                    <b>{t.title}</b>
                    <div className="row">
                      <span className="tag">{t.status}</span>
                      <span className="dots">
                        {[...new Set(linked.map((s) => s.agent))].map((a) => (
                          <span key={a} title={a}>
                            {dot(a)}
                          </span>
                        ))}
                        {linked.length > 0 && (
                          <small>
                            {linked.length}{" "}
                            {linked.length === 1 ? "session" : "sessions"}
                          </small>
                        )}
                        {attributed.length > 0 &&
                          compact(attributed.reduce((n, s) => n + s.tokens, 0))}
                      </span>
                    </div>
                  </button>
                );
              })}
              {!list.length && <p className="empty">No tickets</p>}
            </section>
          );
        })}
      </div>
    </>
  );
  return (
    <>
      <div className="instrument">
        <button
          className="wordmark"
          aria-label="Cerebro overview"
          onClick={() => navigate(0)}
        >
          <strong>Cerebro</strong>
        </button>
        <span className="telemetry">
          <i className={live ? "on" : ""} />
          {live ? "Live" : "Polling"}{" "}
          <time>
            {clock(now)}:{String(now % 60).padStart(2, "0")} AEST
          </time>
        </span>
        {path && view === 0 && (
          <button className="scope" onClick={() => filter("")}>
            {nameOf(path)} <X />
          </button>
        )}
        {view !== 0 && location.protocol === "https:" && (
          <button
            aria-label="Sign out"
            onClick={async () => {
              await signOut();
            }}
          >
            <LogOut />
          </button>
        )}
        <Command onSelect={navigate} />
      </div>
      <main
        className={
          view === 0 ? "monitor" + (focus ? " immersive" : "") : "wrap details"
        }
      >
        {error && <p role="alert">{error}</p>}
        {view !== 0 && (
          <div className="row tools">
            <h1>
              {
                ["Agent activity", "Work board", "Sessions", "Account usage"][
                  view
                ]
              }
            </h1>
            {view !== 3 && (
              <>
                <label className="picker">
                  <Folder />
                  <select
                    aria-label="Filter projects"
                    value={path}
                    onChange={(e) => filter(e.target.value)}
                  >
                    <option value="">All projects</option>
                    {projects.map((p) => (
                      <option key={p.path} value={p.path}>
                        {p.path}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="primary" onClick={() => open("new")}>
                  <Plus />
                  New ticket
                </button>
              </>
            )}
          </div>
        )}
        {view === 3 && (
          <section
            className="panel usage-display"
            aria-label="Graph display settings"
          >
            <label className="row">
              <input
                type="checkbox"
                role="switch"
                checked={data.showCacheReads ?? false}
                disabled={savingDisplay}
                onChange={(e) => void toggleCacheReads(e.target.checked)}
                aria-describedby="cache-display-description"
              />
              Show cache reads on the overview
            </label>
            <small id="cache-display-description">
              A thin violet strip below the graph shows cache reads per second
              on the same timeline with its own scale. The main graph shows a
              30-second average of burn units per second, weighted by model
              relative to Sonnet. Hover or tap the rate for raw tokens per
              second. Cache reads are excluded.
            </small>
            {displayError && <p role="alert">{displayError}</p>}
          </section>
        )}
        {view === 0 && (
          <Chart immersive={focus} open={open} state={data} path={path} />
        )}
        {view === 1 && (
          <>
            {board}
            <Flow
              data={data}
              sessions={data.sessions.filter(inScope)}
              tickets={tickets}
              now={now}
            />
          </>
        )}
        {view === 2 && (
          <>
            <div className="row section">
              <h2>
                {sessions.length}{" "}
                {sessions.length === 1 ? "session" : "sessions"}
              </h2>
              <input
                aria-label="Search sessions"
                placeholder="Summary, agent, ID, model or ticket"
                value={search}
                onChange={(e) => find(e.target.value)}
              />
            </div>
            <section className="panel">
              {sessions
                .filter((s) =>
                  matches(
                    sessionSummary(data, s),
                    ...Object.values({
                      ...s,
                      attention: currentAttention(s, now),
                    }),
                    ...(sessionTickets.get(s) ?? []).map(
                      (id) => `CB-${id} ${ticketTitles.get(id) ?? ""}`,
                    ),
                    sessionTickets.get(s)?.length ? "" : "unlinked",
                  ),
                )
                .map((s) => (
                  <button
                    className="session"
                    key={sessionKey(s)}
                    onClick={() => open(s)}
                  >
                    <strong className="session-summary">
                      {sessionSummary(data, s)}
                    </strong>
                    <b>
                      {dot(s.agent)}
                      {s.agent}
                    </b>
                    <span>
                      {s.source} ·{" "}
                      {s.ended
                        ? "Ended"
                        : isQuiet(s, now)
                          ? "Idle"
                          : (currentAttention(s, now) ?? s.event ?? "Open")}
                    </span>
                    <code>{s.session}</code>
                    <span>
                      {sessionTickets
                        .get(s)
                        ?.map((id) => {
                          const title = ticketTitles.get(id);
                          return title ? `CB-${id} · ${title}` : `CB-${id}`;
                        })
                        .join(", ") || "Unlinked"}
                    </span>
                    <span>
                      {s.measured ? compact(s.tokens) + " tokens" : "No usage"}
                    </span>
                    <small>{date(s.updated)}</small>
                  </button>
                ))}
              {!sessions.length && (
                <p className="empty">
                  Sessions appear when an agent hook registers.
                </p>
              )}
            </section>
          </>
        )}
        {view === 3 && (
          <div className="quotas">
            {agents.map((agent) => {
              const q = data.quotas.find((q) => q.agent === agent);
              const group = data.sessions.filter(
                (s) => s.agent === agent && s.measured,
              );
              const limits: {
                Name: string;
                Used: number;
                Reset: number | null;
              }[] = q ? JSON.parse(q.data) : [];
              return (
                <section className="panel" key={agent}>
                  <h2>
                    {dot(agent)}
                    {agent}
                  </h2>
                  <div className="headline">
                    {group.length
                      ? compact(group.reduce((n, s) => n + s.tokens, 0))
                      : "—"}
                    <small>total tokens</small>
                  </div>
                  {limits.map((l, i) => (
                    <div key={i}>
                      <div className="row">
                        <b>{l.Name}</b>
                        {l.Used.toFixed(1)}%
                      </div>
                      <progress max={100} value={l.Used} />
                      <small>
                        {l.Reset ? "Resets " + date(l.Reset) : "Reset unknown"}
                      </small>
                    </div>
                  ))}
                  <p>
                    {q
                      ? (now - q.sampled > 180 ? "Stale · " : "Updated ") +
                        date(q.sampled)
                      : "Quota unavailable"}
                  </p>
                </section>
              );
            })}
          </div>
        )}
        {view === 2 && (
          <>
            <h2 className="section">Recent activity</h2>
            <section className="panel">
              {data.events
                .filter((e) => !path || ids.has(e.ticket))
                .slice(0, 8)
                .map((e, i) => (
                  <div className="event" key={i}>
                    <code>{clock(e.time)} AEST</code>
                    <b>{e.ticket ? "CB-" + e.ticket : e.kind}</b>
                    {e.detail}
                  </div>
                ))}
              {!data.events.length && (
                <p className="empty">
                  Create a ticket or register a session to begin.
                </p>
              )}
            </section>
          </>
        )}
      </main>
      {modal && (
        <Editor
          data={data}
          now={now}
          modal={modal}
          path={path}
          close={() => open(undefined)}
          saved={async (keepOpen = false) => {
            if (!keepOpen) open(undefined);
            const r = await apiFetch("/api/v1/state", {
              signal: AbortSignal.timeout(7000),
            });
            if (r.ok) set(await r.json());
            else if (keepOpen) throw Error("Couldn’t refresh session details.");
          }}
        />
      )}
    </>
  );
}
function Editor({
  data,
  now,
  modal,
  path,
  close,
  saved,
}: {
  data: State;
  now: number;
  modal: Modal;
  path: string;
  close: () => void;
  saved: (keepOpen?: boolean) => Promise<void>;
}) {
  const [snapshot] = useState(data);
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [key] = useState(crypto.randomUUID());
  const [scope, select] = useState(path);
  const [rows, edit] = useState(Object.entries(mapping(snapshot, path)));
  const [inherit, reset] = useState(
    Boolean(path && !snapshot.projects.find((p) => p.path === path)?.workflow),
  );
  const ticket = typeof modal === "object" && "id" in modal ? modal : null;
  const session =
    typeof modal === "object" && "session" in modal
      ? (data.sessions.find((s) => sessionKey(s) === sessionKey(modal)) ??
        modal)
      : null;
  const project = snapshot.projects.find((p) => p.path === scope);
  const current = ticket?.path ?? scope;
  const nearest = snapshot.projects
    .filter((p) => current === p.path || current.startsWith(p.path + "/"))
    .sort((a, b) => b.path.length - a.path.length)[0];
  const statuses = [
    ...stages,
    ...Object.keys(mapping(snapshot, nearest?.path ?? "")),
  ];
  const linkedIds = session ? ticketIds(data, session) : [];
  const attention = session && currentAttention(session, now);
  const sessionReports = session
    ? data.recent.filter((row) => sessionKey(row) === sessionKey(session))
    : [];
  const relationships = useMemo(
    () => describe(data.sessions.map((s) => ({ s, rows: [], issues: [] }))),
    [data.sessions],
  );
  const sessionId = session ? sessionKey(session) : null;
  const parentId = relationships.find((item) => item.id === sessionId)?.parent;
  const parentSession = relationships.find((item) => item.id === parentId)?.s;
  const children = relationships.filter((item) => item.parent === sessionId);
  const rate = (field: "fresh" | "cache") => {
    const value = session
      ? sessionRate(session, sessionReports, now, field)
      : null;
    return value == null ? null : value.toFixed(1) + " t/s";
  };
  const availableTickets = data.tickets.filter(
    (t) => !linkedIds.includes(t.id),
  );
  const [selectedTicket, chooseTicket] = useState("");
  const [summaryDraft, editSummary] = useState<string | null>(null);
  async function saveSummary(value: string) {
    if (!session || busy) return;
    const summary = value.trim();
    if (summary.length > 240 || /[\r\n\u2028\u2029]/.test(summary)) {
      fail("Use one line of up to 240 characters.");
      return;
    }
    setBusy(true);
    fail("");
    try {
      await send({
        kind: "summary",
        key: crypto.randomUUID(),
        agent: session.agent,
        source: session.source,
        session: session.session,
        summary,
      });
      await saved(true);
      editSummary(null);
    } catch (cause) {
      fail(
        cause instanceof Error ? cause.message : "Couldn’t save the summary.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function addLink(requestedTicket: number) {
    if (!session || busy) return;
    setBusy(true);
    fail("");
    try {
      await send({
        key: crypto.randomUUID(),
        kind: "link",
        ticket: requestedTicket,
        agent: session.agent,
        source: session.source,
        session: session.session,
      });
      chooseTicket("");
      await saved(true);
    } catch (e) {
      fail(e instanceof Error ? e.message : "Couldn’t update ticket links.");
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (session) {
      if (summaryDraft !== null) {
        await saveSummary(summaryDraft);
        return;
      }
      const target = availableTickets.find(
        (t) => String(t.id) === selectedTicket,
      );
      if (target) await addLink(target.id);
      return;
    }
    setBusy(true);
    const values = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (
        modal === "workflow" &&
        !inherit &&
        new Set(rows.map((r) => r[0])).size !== rows.length
      )
        throw Error("Choose unique names.");
      await send({
        key,
        ...(modal === "new"
          ? {
              kind: "create",
              path: scope,
              title: values.title,
              status: values.status,
            }
          : modal === "workflow"
            ? {
                kind: "workflow",
                path: scope,
                version: project?.version ?? 0,
                workflow: inherit ? null : Object.fromEntries(rows),
              }
            : ticket && {
                kind: "move",
                ticket: ticket.id,
                status: values.status,
                version: ticket.version,
              }),
      });
      await saved();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Save failed");
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={(d) => {
        if (d && !d.open) d.showModal();
      }}
      onCancel={close}
    >
      <form onSubmit={submit}>
        <div className="row">
          <h2>
            {ticket
              ? "CB-" + ticket.id
              : session
                ? session.agent + " session"
                : modal === "new"
                  ? "New ticket"
                  : "Workflows"}
          </h2>
          <button type="button" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {modal === "new" && (
          <>
            <label>
              Title
              <input
                required
                name="title"
                maxLength={180}
                placeholder="What needs doing?"
              />
            </label>
            <label>
              Project path
              <input
                required
                list="projects"
                value={scope}
                onChange={(e) => select(e.target.value)}
                placeholder="/Users/me/Developer/project"
              />
            </label>
            <datalist id="projects">
              {data.projects
                .filter((p) => p.path)
                .map((p) => (
                  <option key={p.path}>{p.path}</option>
                ))}
            </datalist>
          </>
        )}
        {ticket && (
          <>
            <b>{ticket.title}</b>
            <code>{ticket.path}</code>
          </>
        )}
        {(ticket || modal === "new") && (
          <label>
            Status
            <select
              key={current}
              name="status"
              defaultValue={ticket?.status ?? "New"}
            >
              {statuses.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        {ticket &&
          data.sessions
            .filter((s) => ticketIds(data, s).includes(ticket.id))
            .map((s) => (
              <code key={sessionKey(s)}>
                {s.agent} · {s.source} · {s.session}
              </code>
            ))}
        {session && (
          <>
            <div className="session-summary-editor">
              {summaryDraft === null ? (
                <>
                  <strong>{sessionSummary(data, session)}</strong>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      fail("");
                      editSummary(session.summary ?? "");
                    }}
                  >
                    Edit summary
                  </button>
                </>
              ) : (
                <>
                  <label>
                    Session summary
                    <input
                      autoFocus
                      maxLength={240}
                      disabled={busy}
                      value={summaryDraft}
                      onChange={(e) => editSummary(e.target.value)}
                    />
                  </label>
                  <div className="row">
                    <button type="submit" className="primary" disabled={busy}>
                      Save summary
                    </button>
                    {session.summary && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void saveSummary("")}
                      >
                        Clear summary
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        fail("");
                        editSummary(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              )}
            </div>
            <div className="ticket-links">
              <b>Linked tickets</b>
              {linkedIds.length ? (
                <ul>
                  {linkedIds.map((id) => {
                    const linked = data.tickets.find((t) => t.id === id);
                    return (
                      <li className="row" key={id}>
                        <span>
                          <code>CB-{id}</code>
                          {linked && ` · ${linked.title}`}
                          {linked && (
                            <small>
                              {linked.status}
                              {mapping(data, linked.path)[linked.status] &&
                                " · " +
                                  mapping(data, linked.path)[linked.status]}
                            </small>
                          )}
                          {session.ticket === id && (
                            <small>Primary · receives session tokens</small>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <small>No tickets linked</small>
              )}
            </div>
            {summaryDraft === null && availableTickets.length > 0 && (
              <label>
                Link to ticket
                <select
                  value={selectedTicket}
                  disabled={busy}
                  onChange={(e) => chooseTicket(e.target.value)}
                >
                  <option value="">Select a ticket</option>
                  {availableTickets.map((t) => (
                    <option key={t.id} value={t.id}>
                      CB-{t.id} · {t.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <dl className="session-details">
              {Object.entries({
                "Session ID": session.session,
                "Conversation ID": session.conversationId,
                "Turn ID": session.turnId,
                "Parent ID": session.parentId,
                Source: session.source,
                Project: session.path,
                Model: session.model,
                Branch: session.branch,
                "Conversation started": date(session.started),
                "Run started": date(session.runStarted ?? session.started),
                "Last report": date(session.updated),
                Elapsed: durationText(
                  (session.ended ? session.updated : now) -
                    (session.runStarted ?? session.started),
                ),
                ...(attention
                  ? {
                      "Needs attention": attention,
                      Since: session.attentionSince
                        ? date(session.attentionSince)
                        : null,
                    }
                  : {}),
                "Session rate · 30s average": rate("fresh"),
                "Cache read rate · 30s average": rate("cache"),
                "Total tokens": session.measured
                  ? session.tokens.toLocaleString()
                  : null,
                "Cache reads": session.cacheReadTokens?.toLocaleString(),
                "Latest request": session.contextTokens?.toLocaleString(),
                "Context window": session.contextWindow?.toLocaleString(),
                ...(session.contextTokens != null && session.contextWindow
                  ? {
                      "Latest request / window estimate": new Intl.NumberFormat(
                        "en-AU",
                        { style: "percent", maximumFractionDigits: 1 },
                      ).format(session.contextTokens / session.contextWindow),
                    }
                  : {}),
              }).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v ?? "Unavailable"}</dd>
                </div>
              ))}
            </dl>
            <div className="session-relationships">
              <b>Related sessions</b>
              <div>
                Parent session{" "}
                {parentSession?.session ?? session.parentId ?? "None"}
              </div>
              <div>
                {children.length}{" "}
                {children.length === 1 ? "child session" : "child sessions"}
              </div>
              {children.length > 0 && (
                <ul>
                  {children.map(({ id, s }) => (
                    <li key={id}>
                      {s.agent} · {s.model} ·{" "}
                      {s.ended ? "Ended" : isQuiet(s, now) ? "Idle" : "Open"}
                      <br />
                      {sessionSummary(data, s)}
                      <br />
                      <code>{s.session}</code>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
        {modal === "workflow" && (
          <>
            <label>
              Configure
              <select
                value={scope}
                onChange={(e) => {
                  const p = e.target.value;
                  select(p);
                  edit(Object.entries(mapping(snapshot, p)));
                  reset(
                    Boolean(
                      p &&
                      !snapshot.projects.find((x) => x.path === p)?.workflow,
                    ),
                  );
                }}
              >
                {snapshot.projects.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.path || "Account defaults"}
                  </option>
                ))}
              </select>
            </label>
            {scope && (
              <label className="row">
                <input
                  type="checkbox"
                  checked={inherit}
                  onChange={(e) => reset(e.target.checked)}
                />
                Use account defaults
              </label>
            )}
            <small>
              Custom statuses roll up into New, Building, Merging or Done. Move
              tickets before removing a status.
            </small>
            {!inherit && (
              <>
                {rows.map(([name, stage], i) => (
                  <div className="row" key={i}>
                    <input
                      required
                      maxLength={32}
                      aria-label="Custom status"
                      value={name}
                      placeholder="In review"
                      onChange={(e) =>
                        edit(
                          rows.map((r, j) =>
                            i === j ? [e.target.value, stage] : r,
                          ),
                        )
                      }
                    />
                    <select
                      aria-label="Core stage"
                      value={stage}
                      onChange={(e) =>
                        edit(
                          rows.map((r, j) =>
                            i === j ? [name, e.target.value] : r,
                          ),
                        )
                      }
                    >
                      {stages.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-label="Remove status"
                      onClick={() => edit(rows.filter((_, j) => i !== j))}
                    >
                      <X />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => edit([...rows, ["", "Building"]])}
                >
                  <Plus />
                  Add status
                </button>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {(!session ||
          (summaryDraft === null && availableTickets.length > 0)) && (
          <button
            disabled={busy || Boolean(session && !selectedTicket)}
            className="primary"
          >
            {busy
              ? "Saving…"
              : session
                ? "Add link"
                : modal === "new"
                  ? "Create ticket"
                  : "Save changes"}
          </button>
        )}
      </form>
    </dialog>
  );
}
const root = document.getElementById("root");
if (root) {
  const studio = /^\/studio\/?$/.test(location.pathname);
  const Studio = lazy(() => import("./Studio"));
  createRoot(root).render(
    studio ? (
      <Suspense fallback={null}>
        <Studio />
      </Suspense>
    ) : (
      <App />
    ),
  );
}
