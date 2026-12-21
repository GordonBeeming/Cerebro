import {
  agents,
  stages,
  mapping,
  type Session,
  type Ticket,
  type State,
} from "./data";
const hues = ["#ffad80", "#57d5ef", "#c7a7ff", "#b1c7ff"];
export default function Flow({
  data,
  sessions,
  tickets,
  now,
}: {
  data: State;
  sessions: Session[];
  tickets: Ticket[];
  now: number;
}) {
  const byId = new Map(
    tickets.map((t) => [t.id, mapping(data, t.path)[t.status] ?? t.status]),
  );
  const lanes = [...stages, "Unlinked"];
  const open = sessions.filter((s) => !s.ended);
  const links = agents
    .flatMap((agent, i) =>
      lanes.map((stage, j) => {
        const group = open.filter(
          (s) =>
            s.agent === agent &&
            (s.ticket ? byId.get(s.ticket) : "Unlinked") === stage,
        );
        const hot = group.some(
          (s) => now - s.updated < 45 && s.event !== "Stop",
        );
        return {
          i,
          j,
          hot,
          count: group.length,
          path:
            "M0 " +
            (i * 60 + 40) +
            " C290 " +
            (i * 60 + 40) +
            " 310 " +
            (j * 48 + 24) +
            " 600 " +
            (j * 48 + 24),
        };
      }),
    )
    .filter((l) => l.count);
  return (
    <section className="flow panel">
      <div className="row">
        <h2>Session routes</h2>
        <small>Moving dots show reports in the last 45 seconds</small>
      </div>
      <div className="routes">
        <div>
          {agents.map((a, i) => (
            <b key={a} style={{ color: hues[i] }}>
              {a}
              <span>{open.filter((s) => s.agent === a).length}</span>
            </b>
          ))}
        </div>
        <svg
          viewBox="0 0 600 240"
          preserveAspectRatio="none"
          role="img"
          aria-label={
            links
              .map((l) => agents[l.i] + " to " + lanes[l.j] + ": " + l.count)
              .join(", ") || "No open sessions"
          }
        >
          {links.map((l) => (
            <g key={l.i + "." + l.j} fill="none" stroke={hues[l.i]}>
              <path
                d={l.path}
                strokeOpacity=".45"
                strokeWidth={Math.min(14, 3 + l.count * 2)}
              />
              {l.hot && (
                <path
                  className="pulse"
                  d={l.path}
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray="2 80"
                />
              )}
            </g>
          ))}
        </svg>
        <div>
          {lanes.map((stage, j) => (
            <b key={stage}>
              {stage}
              <span>
                {links
                  .filter((l) => l.j === j)
                  .reduce((n, l) => n + l.count, 0)}
              </span>
            </b>
          ))}
        </div>
      </div>
    </section>
  );
}
