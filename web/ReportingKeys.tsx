import { useEffect, useRef, useState } from "react";
import { Cloud, Copy, KeyRound, Monitor, X } from "lucide-react";
import { accountLabel, apiFetch } from "./auth";
import "./keys.css";

type KeyInfo = {
  id: string;
  name: string;
  source: "Local" | "Cloud";
  createdAt: number;
  lastUsedAt: number | null;
};
type Action = { type: "Rotate" | "Revoke"; key: KeyInfo };
type Issued = { key: KeyInfo; token: string };

const path = "/api/v1/keys";
const date = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Brisbane",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const when = (seconds: number) => date.format(seconds * 1000) + " AEST";

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await apiFetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    ...options,
  });
  if (response.status === 401 || response.status === 403)
    throw Error("Sign in again to manage your keys.");
  if (response.status === 404)
    throw Error("This key is no longer active. Refresh your list.");
  if (response.status === 409)
    throw Error("Your key list has changed. Refresh it before continuing.");
  if (response.status === 400)
    throw Error("Check the name and source, then try again.");
  if (!response.ok)
    throw Error("Cerebro could not complete that request. Refresh your list.");
  if (options.method === "DELETE") return undefined as T;
  return response.json();
}

export default function ReportingKeys({ dismiss }: { dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [owner, setOwner] = useState("");
  const [keys, setKeys] = useState<KeyInfo[]>([]);
  const [name, setName] = useState("");
  const [source, setSource] = useState<KeyInfo["source"]>("Local");
  const [action, setAction] = useState<Action>();
  const [issued, setIssued] = useState<Issued>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function load() {
    setPending(true);
    setError("");
    setStatus("");
    setOwner("");
    setKeys([]);
    setAction(undefined);
    try {
      const account = await request<{ owner: string; local: boolean }>(
        "/api/v1/account",
      );
      if (account.local)
        throw Error("Reporting keys are only available online.");
      const [label, list] = await Promise.all([
        accountLabel(account.owner),
        request<KeyInfo[]>(path),
      ]);
      setOwner(label);
      setKeys(list);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to load reporting keys.",
      );
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    dialog.current?.showModal();
    void load();
  }, []);

  async function change() {
    if (pending || issued || error) return;
    setPending(true);
    setStatus("");
    try {
      if (action?.type === "Revoke") {
        await request(path + "/" + action.key.id, { method: "DELETE" });
        setKeys(keys.filter((k) => k.id !== action.key.id));
        setStatus("Revoked " + action.key.name + ".");
      } else {
        const result = action
          ? await request<Issued>(path + "/" + action.key.id + "/rotate", {
              method: "POST",
            })
          : await request<Issued>(path, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name: name.trim(), source }),
            });
        setKeys([result.key, ...keys.filter((k) => k.id !== action?.key.id)]);
        setIssued(result);
        if (!action) setName("");
      }
      setAction(undefined);
    } catch (e) {
      setError(
        e instanceof TypeError || e instanceof DOMException
          ? "Connection interrupted. Refresh before retrying. Rotate any new key you didn’t receive."
          : e instanceof Error
            ? e.message
            : "Refresh before retrying.",
      );
    } finally {
      setPending(false);
    }
  }
  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setStatus("Copied to clipboard.");
    } catch {
      setStatus("Select and copy the key manually.");
    }
  }
  return (
    <dialog
      ref={dialog}
      className="key-sheet"
      aria-labelledby="keys-title"
      onCancel={(e) => {
        if (issued || (pending && owner)) e.preventDefault();
      }}
      onClose={dismiss}
    >
      <header className="row">
        <h2 id="keys-title">
          <KeyRound /> Reporting keys
        </h2>
        <button
          aria-label="Close reporting keys"
          disabled={!!issued || (pending && !!owner)}
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
      </header>
      {owner && <p className="key-owner">{owner}</p>}
      {pending && !owner && <p role="status">Loading your keys…</p>}
      {error ? (
        <div className="key-box">
          <p role="alert">{error}</p>
          <button onClick={load}>Refresh keys</button>
        </div>
      ) : issued ? (
        <div className="key-box">
          <h3>
            {issued.key.name} · {issued.key.source}
          </h3>
          <p>
            Save this key now. You can’t see it again. Store it in 1Password for
            your collector or as <code>CEREBRO_API_KEY</code> in the runner’s
            secret manager.
          </p>
          <input
            autoFocus
            aria-label="New reporting key"
            autoComplete="off"
            spellCheck={false}
            readOnly
            value={issued.token}
            onFocus={(e) => e.target.select()}
          />
          <div className="row">
            <button onClick={() => void copy(issued.token)}>
              <Copy />
              Copy
            </button>
            <button
              className="primary"
              onClick={() => {
                setIssued(undefined);
                setStatus("");
              }}
            >
              I’ve saved it
            </button>
          </div>
        </div>
      ) : action ? (
        <div className="key-box">
          <h3>
            {action.type} {action.key.name}?
          </h3>
          <code>
            {action.key.source} · {action.key.id.slice(0, 8)}
          </code>
          <p>
            The current key will stop working immediately.{" "}
            {action.type === "Rotate"
              ? "Update the collector or runner with the replacement key."
              : "Existing reports will stay in your account."}
          </p>
          <div className="row">
            <button
              autoFocus
              disabled={pending}
              onClick={() => setAction(undefined)}
            >
              Cancel
            </button>
            <button
              disabled={pending}
              className={action.type === "Rotate" ? "primary" : "key-danger"}
              onClick={change}
            >
              {action.type} key
            </button>
          </div>
        </div>
      ) : (
        owner && (
          <>
            <p>
              Use one key per Mac or cloud runner. Keys can report activity and
              update tickets in your account. They can’t read the dashboard.
            </p>
            {keys.length < 20 ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void change();
                }}
              >
                <label>
                  Name
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={64}
                    placeholder={
                      source === "Local" ? "Studio Mac" : "Build runner"
                    }
                    required
                    disabled={pending}
                  />
                </label>
                <label>
                  Source
                  <select
                    disabled={pending}
                    value={source}
                    onChange={(e) =>
                      setSource(e.target.value === "Local" ? "Local" : "Cloud")
                    }
                  >
                    <option>Local</option>
                    <option>Cloud</option>
                  </select>
                </label>
                <button className="primary" disabled={pending || !name.trim()}>
                  Create key
                </button>
              </form>
            ) : (
              <p>Revoke an unused key to create another.</p>
            )}
            <div className="row">
              <h3>Active keys · {keys.length}/20</h3>
              <button onClick={load} disabled={pending}>
                Refresh
              </button>
            </div>
            {!keys.length && <p>No active keys yet.</p>}
            {keys.map((key) => (
              <section key={key.id} className="key-entry">
                <div>
                  <h3>
                    {key.source === "Local" ? <Monitor /> : <Cloud />}
                    {key.name} <code>{key.id.slice(0, 8)}</code>
                  </h3>
                  <p>
                    {key.source} · Created {when(key.createdAt)}
                  </p>
                  <p>
                    {key.lastUsedAt
                      ? "Last used " + when(key.lastUsedAt)
                      : "Never used"}
                  </p>
                </div>
                <div>
                  <button
                    disabled={pending}
                    onClick={() => {
                      setStatus("");
                      setAction({ type: "Rotate", key });
                    }}
                  >
                    Rotate
                  </button>
                  <button
                    className="key-danger"
                    disabled={pending}
                    onClick={() => {
                      setStatus("");
                      setAction({ type: "Revoke", key });
                    }}
                  >
                    Revoke
                  </button>
                </div>
              </section>
            ))}
          </>
        )
      )}
      {status && <p role="status">{status}</p>}
    </dialog>
  );
}
