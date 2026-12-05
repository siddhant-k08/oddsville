import type { Market } from "@oddsville/shared";
import { clockLabel, dayLength, percent } from "../lib/describe";
import type { Me } from "../lib/guest";

type Props = {
  clock: { day: number; minute: number } | null;
  tickMs: number;
  markets: Market[];
  /** How many markets have settled and moved to the archive. */
  archived: number;
  prices: Record<string, number>;
  pools: Record<string, { yes: string; poolId: string }>;
  connection: "connecting" | "live" | "offline";
  me: Me | null;
  onMarket: (marketId: string) => void;
  onWallet: () => void;
  onSuggest: () => void;
  onArchive: () => void;
  onMoveIn: () => void;
  onGuide: () => void;
  onReckoning: () => void;
};

function status(market: Market, yes: number): string {
  if (market.status === "closed") return "closed, awaiting result";
  const moved = Math.round((yes - market.openingProbability) * 100);
  if (moved !== 0) return `${moved > 0 ? "up" : "down"} ${Math.abs(moved)} since open`;
  return `closes Day ${market.closeDay}`;
}

function MarketCard({ market, price, onOpen }: { market: Market; price: number | undefined; onOpen: () => void }) {
  const yes = price ?? market.openingProbability;
  const tone = yes >= 0.5 ? "up" : "down";
  return (
    <button type="button" className="market-card" data-status={market.status} onClick={onOpen} aria-label={`${market.question} ${percent(yes)} yes. Open to bet.`}>
      <h2 className="market-question">{market.question}</h2>
      {market.suggestedBy && <p className="market-by">Suggested by {market.suggestedBy.name}</p>}
      <p className="market-price">
        <span className={`market-odds ${tone}`}>{percent(yes)}</span>
        <span className="market-yes">yes</span>
        <span className="market-status">{status(market, yes)}</span>
      </p>
      <div className="market-bar" aria-hidden="true">
        <span style={{ left: `${yes * 100}%` }} />
      </div>
    </button>
  );
}

/** The odds board: the town's name and clock, then every market still unsettled. */
export function Board({ clock, tickMs, markets, archived, prices, connection, me, onMarket, onWallet, onSuggest, onArchive, onMoveIn, onGuide, onReckoning }: Props) {
  const suggest = (
    <button type="button" className="market-card suggest-card" onClick={onSuggest}>
      <span className="suggest-plus" aria-hidden="true">
        +
      </span>
      <span className="market-question">Suggest a market</span>
      <span className="market-status">Ask the Gazette about anyone in town</span>
    </button>
  );
  const moveIn = (
    <button type="button" className="market-card suggest-card" onClick={onMoveIn}>
      <span className="suggest-plus" aria-hidden="true">
        +
      </span>
      <span className="market-question">Move someone in</span>
      <span className="market-status">Make your own resident</span>
    </button>
  );
  const archive = archived > 0 && (
    <button type="button" className="market-card archive-card" onClick={onArchive}>
      <span className="archive-count">{archived}</span>
      <span className="market-question">{archived === 1 ? "Finished market" : "Finished markets"}</span>
      <span className="market-status">Open the archive</span>
    </button>
  );
  return (
    <header className="board">
      <div className="board-title">
        <h1>Oddsville</h1>
        <p className="board-clock">{clock ? clockLabel(clock) : "Waking up"}</p>
        <p className="board-pace">{connection === "offline" ? "Reconnecting" : dayLength(tickMs)}</p>
        <button type="button" className="wallet-chip" onClick={onWallet}>
          {me?.funded ? `${me.dollars.toFixed(0)} ODD${me.rank ? `, rank ${me.rank}` : ""}` : "Play: get 100 ODD"}
        </button>
        <span className="board-links">
          <button type="button" className="guide-chip" onClick={onGuide}>
            How it works
          </button>
          <button type="button" className="guide-chip" onClick={onReckoning}>
            Who lied?
          </button>
        </span>
      </div>
      {markets.length > 0 ? (
        <div className="board-markets" tabIndex={0} aria-label="Markets">
          {markets.map((m) => (
            <MarketCard key={m.id} market={m} price={prices[m.id]} onOpen={() => onMarket(m.id)} />
          ))}
          {suggest}
          {moveIn}
          {archive}
        </div>
      ) : (
        <>
          <p className="board-empty">The Gazette opens markets at 08:00, 12:00, 16:00 and 20:00.</p>
          {suggest}
          {moveIn}
          {archive}
        </>
      )}
    </header>
  );
}
