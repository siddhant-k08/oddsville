import type { Market, Side } from "@oddsville/shared";
import { useEffect, useState } from "react";
import { percent } from "../lib/describe";
import { api, type BetResult, type Me, type TradeRow } from "../lib/guest";
import { ProofChip } from "./HederaLog";

type Props = {
  market: Market;
  price: number | undefined;
  pool: { yes: string } | undefined;
  me: Me | null;
  token: string | null;
  onBet: (result: BetResult) => void;
  onPlay: () => void;
  onClose: () => void;
  /** Residents who sell tips, by id and name; picking one opens their tip on this market. */
  tipsters?: { id: string; name: string }[];
  onTip?: (residentId: string) => void;
};

const AMOUNTS = [5, 10, 20] as const;

const holding = (dollars: number, held: { yes: number; no: number } | undefined) =>
  [`${dollars.toFixed(2)} ODD`, ...(held?.yes ? [`${held.yes.toFixed(2)} YES`] : []), ...(held?.no ? [`${held.no.toFixed(2)} NO`] : [])].join(", ");

/** One market: its odds, a bet on its Uniswap pool, and who bet before you. */
export function MarketSheet({ market, price, pool, me, token, onBet, onPlay, onClose, tipsters = [], onTip }: Props) {
  const [side, setSide] = useState<Side>("yes");
  const [amount, setAmount] = useState<(typeof AMOUNTS)[number]>(10);
  const [after, setAfter] = useState<number | null>(null);
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<BetResult | null>(null);
  const yes = market.status === "resolved" ? (market.outcome === "yes" ? 1 : 0) : (price ?? market.openingProbability);
  const open = market.status === "open" && pool !== undefined;
  const held = me?.shares[market.id];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let stop = false;
    api<{ trades: TradeRow[] }>(`/markets/${market.id}/trades`)
      .then((body) => !stop && setTrades(body.trades))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [market.id, done]);

  useEffect(() => {
    if (!open) return;
    let stop = false;
    const timer = setTimeout(() => {
      api<{ priceAfter: number }>(`/quote?marketId=${encodeURIComponent(market.id)}&side=${side}&amount=${amount}`)
        .then((body) => !stop && setAfter(body.priceAfter))
        .catch(() => !stop && setAfter(null));
    }, 150);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [market.id, side, amount, open, price]);

  async function bet() {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await api<BetResult>("/guest/trade", { method: "POST", token, body: { marketId: market.id, side, amount } });
      setDone(result);
      onBet(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The bet did not go through.");
    } finally {
      setBusy(false);
    }
  }

  const label = `Bet ${amount} ODD on ${side.toUpperCase()}`;

  return (
    <aside className="panel sheet" aria-label="Market">
      <div className="panel-grip" aria-hidden="true" />
      <header className="sheet-head">
        <h2>{market.question}</h2>
        <button type="button" className="close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9m0-9l-9 9" />
          </svg>
        </button>
      </header>
      <p className="sheet-price">
        <span className={`market-odds ${yes >= 0.5 ? "up" : "down"}`}>{percent(yes)}</span>
        <span className="market-yes">yes</span>
        <span className="sheet-meta">
          {market.status === "open"
            ? `closes Day ${market.closeDay}`
            : market.cancelled
              ? "called off"
              : market.status === "closed"
                ? "closed"
                : `resolved ${market.outcome?.toUpperCase()}`}
        </span>
      </p>

      {!open ? (
        <p className="quiet">{market.status === "open" ? "Its Uniswap pool is still opening. Check back in a few minutes." : "This market no longer trades."}</p>
      ) : !me?.funded ? (
        <section className="bet">
          <h3>Bet on this market</h3>
          <p className="ask-hint">Get 100 test ODD, free, and bet on the town's Uniswap pool. No wallet app needed.</p>
          <button type="button" className="ask-button" onClick={onPlay}>
            Get 100 test ODD
          </button>
        </section>
      ) : (
        <section className="bet" aria-busy={busy}>
          <h3>Place a bet</h3>
          <div className="choice" role="radiogroup" aria-label="Side">
            {(["yes", "no"] as const).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={side === s} className={`choice-${s}`} onClick={() => setSide(s)}>
                {s.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="choice amounts" role="radiogroup" aria-label="Amount">
            {AMOUNTS.map((a) => (
              <button key={a} type="button" role="radio" aria-checked={amount === a} onClick={() => setAmount(a)}>
                {a}
              </button>
            ))}
          </div>
          <p className="bet-preview">
            {after === null ? "Working out the new odds" : `Odds after your bet: ${percent(after)}`}
            <span>
              You hold {holding(me.dollars, held)}. Each winning share pays 1 ODD when the market settles.
            </span>
          </p>
          {error && (
            <p className="ask-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="ask-button" disabled={busy} onClick={bet}>
            {busy ? "Waiting for Sepolia" : label}
          </button>
          {done && (
            <p className="bet-done" aria-live="polite">
              Done. Odds now {percent(done.priceAfter)}. <ProofChip href={done.url} label="Your trade" />
            </p>
          )}
        </section>
      )}

      {market.status === "open" && onTip && tipsters.length > 0 && (
        <section className="panel-section">
          <h3>Get a tip first</h3>
          <p className="quiet">Buy a resident's sealed YES or NO call on this market. If it is wrong, you get 10 ODD back.</p>
          <div className="tipsters">
            {tipsters.map((t) => (
              <button key={t.id} type="button" onClick={() => onTip(t.id)}>
                {t.name}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="panel-section">
        <h3>Latest bets</h3>
        {trades.length === 0 ? (
          <p className="quiet">{open ? "No bets yet. Be the first." : "No recent bets to show."}</p>
        ) : (
          <ul className="trades">
            {trades.map((t) => (
              <li key={t.url}>
                <span>
                  <strong>{t.who}</strong>
                  {t.kind === "visitor" ? " (visitor)" : ""} bet {t.side.toUpperCase()} {t.amount}, to {percent(t.priceAfter)}
                </span>
                <ProofChip href={t.url} label="Tx" />
              </li>
            ))}
          </ul>
        )}
      </section>
      {pool && (
        <p className="panel-note">
          Trades on a Uniswap v4 pool on Sepolia.{" "}
          <a href={`https://sepolia.etherscan.io/token/${pool.yes}`} target="_blank" rel="noreferrer">
            See the YES token
          </a>
        </p>
      )}
    </aside>
  );
}
