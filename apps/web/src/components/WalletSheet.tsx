import { BettorName } from "./BettorName";
import { useEffect, useId, useState, type FormEvent } from "react";
import { api, type Board, type Me } from "../lib/guest";

type Props = {
  me: Me | null;
  token: string | null;
  questions: Record<string, string>;
  claim: (name: string) => Promise<Me>;
  onMe: (me: Me) => void;
  onClose: () => void;
};

const money = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}`;

/** The visitor's guest wallet and the leaderboard. Before the first claim, a short form to get test money. */
export function WalletSheet({ me, token, questions, claim, onMe, onClose }: Props) {
  const [board, setBoard] = useState<Board | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const field = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let stop = false;
    api<Board>("/leaderboard", { token })
      .then((b) => !stop && setBoard(b))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [token, me]);

  async function run(job: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const submitClaim = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await claim(name);
    });
  };
  const rename = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => onMe(await api<Me>("/guest/name", { method: "POST", token, body: { name } })));
  };
  const topUp = () => void run(async () => onMe(await api<Me>("/guest/claim", { method: "POST", token, body: {} })));
  const reveal = () => void run(async () => setKey((await api<{ privateKey: string }>("/guest/key", { method: "POST", token })).privateKey));

  return (
    <aside className="panel sheet" aria-label="Your wallet and the leaderboard">
      <div className="panel-grip" aria-hidden="true" />
      <header className="sheet-head">
        <h2>{me?.funded ? me.name : "Play in Oddsville"}</h2>
        <button type="button" className="close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9m0-9l-9 9" />
          </svg>
        </button>
      </header>

      {!me?.funded ? (
        <form className="ask" onSubmit={submitClaim} aria-busy={busy}>
          <h3>
            <label htmlFor={field}>Your name on the leaderboard</label>
          </h3>
          <input
            id={field}
            className="text-field"
            value={name}
            maxLength={20}
            placeholder={me ? me.name : "Leave empty to be a guest"}
            onChange={(e) => setName(e.target.value)}
            disabled={busy || Boolean(me)}
          />
          <p className="ask-hint">
            The town gives you a wallet on Sepolia with 100 test ODD and gas. Bet on its markets against the residents and other visitors.
            Test money only.
          </p>
          {error && (
            <p className="ask-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="ask-button" disabled={busy}>
            {busy ? "Setting up your wallet, about a minute" : me ? "Finish setting up" : "Get 100 test ODD"}
          </button>
        </form>
      ) : (
        <>
          <dl className="stats">
            <div>
              <dt>ODD</dt>
              <dd>{me.dollars.toFixed(2)}</dd>
            </div>
            <div>
              <dt>Profit</dt>
              <dd className={me.profit >= 0 ? "up" : "down"}>{money(me.profit)}</dd>
            </div>
            <div>
              <dt>Rank</dt>
              <dd>{me.rank ? `${me.rank} of ${board?.players ?? "?"}` : "New"}</dd>
            </div>
          </dl>
          {Object.keys(me.shares).length > 0 && (
            <ul className="odds-list">
              {Object.entries(me.shares).map(([marketId, n]) => (
                <li key={marketId}>
                  <span>{questions[marketId] ?? marketId}</span>
                  <strong>{[n.yes ? `${n.yes.toFixed(2)} YES` : "", n.no ? `${n.no.toFixed(2)} NO` : ""].filter(Boolean).join(", ")}</strong>
                </li>
              ))}
            </ul>
          )}
          {token && <BettorName token={token} />}
          {me.canClaim && (
            <button type="button" className="ask-button" disabled={busy} onClick={topUp}>
              Top up 100 ODD
            </button>
          )}
          {error && (
            <p className="ask-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}

      <section className="panel-section">
        <h3>Leaderboard</h3>
        <p className="quiet">Profit from trading: what you hold now, minus what the town gave you, with YES at the pool price.</p>
        <ol className="board-rows">
          {(board?.top ?? []).map((r) => (
            <li key={`${r.kind}-${r.rank}`} data-you={r.you}>
              <span className="board-rank">{r.rank}</span>
              <span className="board-name">
                {r.name}
                {r.kind === "resident" ? <em> resident</em> : null}
              </span>
              <strong className={r.profit >= 0 ? "up" : "down"}>{money(r.profit)}</strong>
            </li>
          ))}
          {board?.you && !board.top.some((r) => r.you) && (
            <li data-you="true">
              <span className="board-rank">{board.you.rank}</span>
              <span className="board-name">{board.you.name}</span>
              <strong className={board.you.profit >= 0 ? "up" : "down"}>{money(board.you.profit)}</strong>
            </li>
          )}
        </ol>
      </section>

      {me?.funded && (
        <section className="panel-section">
          <h3>Your wallet</h3>
          <form className="rename" onSubmit={rename}>
            <input className="text-field" value={name} maxLength={20} placeholder="New name" aria-label="New name" onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="small-button" disabled={busy || !name.trim()}>
              Rename
            </button>
          </form>
          <p className="panel-note">
            <a href={`https://sepolia.etherscan.io/address/${me.address}`} target="_blank" rel="noreferrer">
              {me.address.slice(0, 10)}…{me.address.slice(-6)}
            </a>{" "}
            on Sepolia. This browser holds its secret; clearing site data loses it.
          </p>
          {key ? (
            <p className="key-box">
              Private key, test money only: <code>{key}</code>
            </p>
          ) : (
            <button type="button" className="small-button" disabled={busy} onClick={reveal}>
              Show my key
            </button>
          )}
        </section>
      )}
    </aside>
  );
}
