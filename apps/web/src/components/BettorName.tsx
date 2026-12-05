import { useEffect, useId, useState, type FormEvent } from "react";
import { api } from "../lib/guest";

type Status = { parent: string; wins: number; left: number; name: string | null; ready: boolean };

const POLL_MS = 15_000;

/** A winner's own name under the town's ENS name. Hidden where the town names nobody. */
export function BettorName({ token }: { token: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useId();
  const pending = status?.name !== null && status?.ready === false;

  useEffect(() => {
    let stop = false;
    const read = () =>
      api<Status>("/guest/ens", { token })
        .then((s) => !stop && typeof s.wins === "number" && setStatus(s))
        .catch(() => undefined);
    void read();
    const timer = pending ? setInterval(read, POLL_MS) : undefined;
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [token, pending]);

  async function claim(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setStatus(await api<Status>("/guest/ens", { method: "POST", token, body: { name: label } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The claim did not go through.");
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;
  if (status.name) {
    return (
      <section className="panel-section">
        <h3>Your ENS name</h3>
        <p className="quiet" aria-live="polite">
          {status.ready ? "Yours, with your profit, wins and tips on record." : "Being registered on Sepolia, about a minute."}
        </p>
        <a className="panel-ens" href={`https://sepolia.app.ens.domains/${status.name}`} target="_blank" rel="noreferrer">
          {status.name}
        </a>
      </section>
    );
  }
  if (status.wins === 0 || status.left === 0) {
    return (
      <section className="panel-section">
        <h3>Your ENS name</h3>
        <p className="quiet">
          {status.left === 0 ? "The town has handed out all its visitor names." : `Back the winning side of a market and claim a name under ${status.parent}.`}
        </p>
      </section>
    );
  }
  return (
    <form className="ask" onSubmit={claim} aria-busy={busy}>
      <h3>
        <label htmlFor={field}>Claim your name</label>
      </h3>
      <input id={field} className="text-field" value={label} maxLength={12} placeholder="yourname" autoComplete="off" disabled={busy} onChange={(e) => setLabel(e.target.value)} />
      <p className="ask-hint">
        You won {status.wins === 1 ? "a market" : `${status.wins} markets`}. The town registers {label.trim().toLowerCase() || "yourname"}.{status.parent} to your wallet, free. {status.left} left.
      </p>
      {error && (
        <p className="ask-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="ask-button" disabled={busy || label.trim().length < 2}>
        {busy ? "Claiming" : "Claim name"}
      </button>
    </form>
  );
}
