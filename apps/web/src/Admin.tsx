import { useState, type FormEvent } from "react";
import { api } from "./lib/guest";

type State = {
  newcomers: { id: string; name: string; job: string; by: string; leaving: boolean }[];
  markets: { id: string; question: string; by: string }[];
  visitors: { address: string; name: string }[];
};

const KEY = "oddsville.adminToken";

const remembered = () => {
  try {
    return sessionStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
};

/** A button that asks once more before doing something that cannot be undone. */
function Confirm({ label, onConfirm, disabled }: { label: string; onConfirm: () => void; disabled: boolean }) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      className="admin-act"
      data-armed={armed}
      disabled={disabled}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) onConfirm();
        setArmed(!armed);
      }}
    >
      {armed ? "Click again to confirm" : label}
    </button>
  );
}

function Visitor({ visitor, busy, onRename }: { visitor: State["visitors"][number]; busy: boolean; onRename: (name: string) => void }) {
  const [name, setName] = useState(visitor.name);
  return (
    <li>
      <input className="text-field" aria-label={`Name of ${visitor.address}`} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
      <code>{visitor.address.slice(0, 10)}</code>
      <button type="button" className="admin-act" disabled={busy || name.trim() === visitor.name} onClick={() => onRename(name)}>
        Rename
      </button>
    </li>
  );
}

/** The town's moderation page. Everything it does needs the admin token, which stays in this tab. */
export function Admin() {
  const [token, setToken] = useState(remembered);
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function call(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const headers = { "x-admin-token": token };
      if (body !== undefined) await api(path, { method: "POST", body, headers });
      setState(await api<State>("/admin/state", { headers }));
      try {
        sessionStorage.setItem(KEY, token);
      } catch {
        // Without storage the token is typed again after a reload.
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  function enter(e: FormEvent) {
    e.preventDefault();
    void call("/admin/state");
  }

  return (
    <main className="admin">
      <h1>Oddsville admin</h1>
      <form onSubmit={enter}>
        <label>
          Admin token
          <input className="text-field" type="password" value={token} autoComplete="off" onChange={(e) => setToken(e.target.value)} />
        </label>
        <button type="submit" className="ask-button" disabled={busy || !token}>
          {state ? "Refresh" : "Open"}
        </button>
      </form>
      {error && (
        <p className="ask-error" role="alert">
          {error}
        </p>
      )}
      {state && (
        <>
          <section>
            <h2>Newcomers</h2>
            {state.newcomers.length === 0 && <p className="quiet">No newcomers in town.</p>}
            <ul>
              {state.newcomers.map((n) => (
                <li key={n.id}>
                  <span>
                    <strong>{n.name}</strong>, {n.job}, brought by {n.by}
                  </span>
                  {n.leaving ? <span className="quiet">On the way out</span> : <Confirm label="Send away" disabled={busy} onConfirm={() => void call("/admin/send-away", { residentId: n.id })} />}
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2>Open visitor markets</h2>
            {state.markets.length === 0 && <p className="quiet">No visitor markets are open.</p>}
            <ul>
              {state.markets.map((m) => (
                <li key={m.id}>
                  <span>
                    <strong>{m.question}</strong> Suggested by {m.by}
                  </span>
                  <Confirm label="Call off" disabled={busy} onConfirm={() => void call("/admin/cancel-market", { marketId: m.id })} />
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2>Visitors</h2>
            {state.visitors.length === 0 && <p className="quiet">No visitors yet.</p>}
            <ul>
              {state.visitors.map((v) => (
                <Visitor key={`${v.address}${v.name}`} visitor={v} busy={busy} onRename={(name) => void call("/admin/rename", { address: v.address, name })} />
              ))}
            </ul>
          </section>
        </>
      )}
    </main>
  );
}
