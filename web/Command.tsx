import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Orbit,
  KeyRound,
  Columns3,
  Terminal,
  Activity,
  Workflow,
  Plus,
  Scan,
  X,
} from "lucide-react";
import "./command.css";
import ReportingKeys from "./ReportingKeys";
import { isHosted } from "./auth";

const baseDestinations = [
  ["Overview", Orbit],
  ["Board", Columns3],
  ["Sessions", Terminal],
  ["Usage", Activity],
  ["Workflows", Workflow],
  ["New ticket", Plus],
  ["Immersive", Scan],
] as const;

function Lens() {
  return (
    <svg
      className="cb-lens"
      viewBox="0 0 64 64"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
    >
      <circle cx="32" cy="32" r="29" strokeDasharray="1 3.55" />
      <circle
        cx="32"
        cy="32"
        r="24"
        strokeWidth="1.8"
        strokeDasharray="31.7 6"
        transform="rotate(30 32 32)"
      />
      <circle cx="32" cy="32" r="17" opacity=".5" />
      <ellipse cx="32" cy="32" rx="17" ry="7" transform="rotate(-34 32 32)" />
      <circle cx="32" cy="32" r="4" fill="currentColor" />
      <circle cx="46" cy="22.5" r="2.5" fill="white" />
    </svg>
  );
}

export default function Command({
  onSelect,
}: {
  onSelect: (index: number) => void;
}) {
  const [showKeys, setShowKeys] = useState(false);
  const destinations = isHosted()
    ? [...baseDestinations, ["Keys", KeyRound] as const]
    : baseDestinations;
  const dialog = useRef<HTMLDialogElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  function toggle() {
    const el = dialog.current;
    if (!el) return;
    if (el.open) el.close();
    else if (!document.querySelector("dialog[open]")) {
      el.showModal();
      items.current[0]?.focus();
    }
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !e.repeat
      ) {
        e.preventDefault();
        toggle();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  function select(index: number) {
    dialog.current?.close();
    if (index === baseDestinations.length) setShowKeys(true);
    else onSelect(index);
  }
  return (
    <>
      <button
        type="button"
        className="cb-switch"
        aria-label="Command menu"
        aria-keyshortcuts="Meta+k Control+k"
        aria-haspopup="dialog"
        title="Command menu (⌘K / Ctrl K)"
        onClick={toggle}
      >
        <Lens />
      </button>
      {showKeys &&
        createPortal(
          <ReportingKeys dismiss={() => setShowKeys(false)} />,
          document.body,
        )}
      {createPortal(
        <dialog
          ref={dialog}
          className="cb-orbit"
          aria-label="Command menu"
          onClick={(e) => {
            if (e.target === e.currentTarget) dialog.current?.close();
          }}
          onKeyDown={(e) => {
            if (e.ctrlKey || e.altKey || e.metaKey) return;
            if (/^[1-9]$/.test(e.key) && Number(e.key) <= destinations.length) {
              select(Number(e.key) - 1);
              return;
            }
            const current = items.current.findIndex(
              (el) => el === document.activeElement,
            );
            const n = destinations.length;
            const positions: Record<string, number> = {
              ArrowRight: (current + 1) % n,
              ArrowDown: (current + 1) % n,
              ArrowLeft: current < 1 ? n - 1 : current - 1,
              ArrowUp: current < 1 ? n - 1 : current - 1,
              Home: 0,
              End: n - 1,
            };
            if (Object.hasOwn(positions, e.key)) {
              e.preventDefault();
              items.current[positions[e.key]]?.focus();
            }
          }}
        >
          <svg
            aria-hidden="true"
            className="cb-rings"
            viewBox="0 0 500 500"
            stroke="currentColor"
            fill="none"
          >
            <circle
              cx="250"
              cy="250"
              r="235"
              strokeDasharray="1 5.15"
              strokeWidth="4"
            />
            <circle cx="250" cy="250" r="175" />
            <circle cx="250" cy="250" r="110" strokeDasharray="1 7" />
            <circle
              cx="250"
              cy="250"
              r="103"
              strokeDasharray="80 12.45"
              strokeWidth="2"
            />
            {destinations.map(([label], i) => (
              <path
                key={label}
                d="M250 182V119"
                transform={
                  "rotate(" + (360 * i) / destinations.length + " 250 250)"
                }
              />
            ))}
          </svg>
          {destinations.map(([label, Icon], i) => {
            const angle = (2 * Math.PI * i) / destinations.length;
            return (
              <button
                type="button"
                className="cb-target"
                key={label}
                ref={(el) => {
                  items.current[i] = el;
                }}
                onClick={() => select(i)}
                style={{
                  left: 50 + 35 * Math.sin(angle) + "%",
                  top: 50 - 35 * Math.cos(angle) + "%",
                }}
              >
                <Icon aria-hidden="true" />
                {label}
              </button>
            );
          })}
          <button
            type="button"
            className="cb-dismiss"
            onClick={toggle}
            aria-label="Close command menu"
          >
            <Lens />
            <X aria-hidden="true" />
          </button>
        </dialog>,
        document.body,
      )}
    </>
  );
}
