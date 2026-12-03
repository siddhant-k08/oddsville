import type { Market } from "@oddsville/shared";
import { clockLabel, dayLength, percent } from "../lib/describe";

type Props = {
  clock: { day: number; minute: number } | null;
  tickMs: number;
  markets: Market[];
  connection: "connecting" | "live" | "offline";
};

function status(market: Market): string {
  if (market.status === "resolved") return `resolved ${market.outcome?.toUpperCase() ?? ""}`;
  if (market.status === "closed") return "closed, awaiting result";
  return `closes Day ${market.closeDay}`;
}

function MarketCard({ market }: { market: Market }) {
  const yes = market.status === "resolved" ? (market.outcome === "yes" ? 1 : 0) : market.openingProbability;
  const tone = yes >= 0.5 ? "up" : "down";
  return (
    <article className="market-card" data-status={market.status}>
      <h2 className="market-question">{market.question}</h2>
      <p className="market-price">
        <span className={`market-odds ${tone}`}>{percent(yes)}</span>
        <span className="market-yes">yes</span>
        <span className="market-status">{status(market)}</span>
      </p>
      <div className="market-bar" role="img" aria-label={`${percent(yes)} chance of yes`}>
        <span style={{ left: `${yes * 100}%` }} />
      </div>
    </article>
  );
}

/** The odds board: the town's name and clock, then every market worth watching. */
export function Board({ clock, tickMs, markets, connection }: Props) {
  return (
    <header className="board">
      <div className="board-title">
        <h1>Oddsville</h1>
        <p className="board-clock">{clock ? clockLabel(clock) : "Waking up"}</p>
        <p className="board-pace">{connection === "offline" ? "Reconnecting" : dayLength(tickMs)}</p>
      </div>
      {markets.length > 0 ? (
        <div className="board-markets" tabIndex={0} aria-label="Markets">
          {markets.map((m) => (
            <MarketCard key={m.id} market={m} />
          ))}
        </div>
      ) : (
        <p className="board-empty">The Gazette opens markets at 08:00, 12:00, 16:00 and 20:00.</p>
      )}
    </header>
  );
}
