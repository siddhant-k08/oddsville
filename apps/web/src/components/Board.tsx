import type { Market } from "@oddsville/shared";
import { clockLabel, dayLength, percent } from "../lib/describe";

type Props = {
  clock: { day: number; minute: number } | null;
  tickMs: number;
  markets: Market[];
  prices: Record<string, number>;
  pools: Record<string, { yes: string; poolId: string }>;
  connection: "connecting" | "live" | "offline";
};

function status(market: Market, yes: number): string {
  if (market.status === "resolved") return `resolved ${market.outcome?.toUpperCase() ?? ""}`;
  if (market.status === "closed") return "closed, awaiting result";
  const moved = Math.round((yes - market.openingProbability) * 100);
  if (moved !== 0) return `${moved > 0 ? "up" : "down"} ${Math.abs(moved)} since open`;
  return `closes Day ${market.closeDay}`;
}

function MarketCard({ market, price, pool }: { market: Market; price: number | undefined; pool: { yes: string } | undefined }) {
  const yes = market.status === "resolved" ? (market.outcome === "yes" ? 1 : 0) : (price ?? market.openingProbability);
  const tone = yes >= 0.5 ? "up" : "down";
  const Card = pool ? "a" : "article";
  const link = pool
    ? { href: `https://sepolia.etherscan.io/token/${pool.yes}`, target: "_blank", rel: "noreferrer", title: "Trades on this market's Uniswap v4 pool" }
    : {};
  return (
    <Card className="market-card" data-status={market.status} {...link}>
      <h2 className="market-question">{market.question}</h2>
      <p className="market-price">
        <span className={`market-odds ${tone}`}>{percent(yes)}</span>
        <span className="market-yes">yes</span>
        <span className="market-status">{status(market, yes)}</span>
      </p>
      <div className="market-bar" role="img" aria-label={`${percent(yes)} chance of yes`}>
        <span style={{ left: `${yes * 100}%` }} />
      </div>
    </Card>
  );
}

/** The odds board: the town's name and clock, then every market worth watching. */
export function Board({ clock, tickMs, markets, prices, pools, connection }: Props) {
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
            <MarketCard key={m.id} market={m} price={prices[m.id]} pool={pools[m.id]} />
          ))}
        </div>
      ) : (
        <p className="board-empty">The Gazette opens markets at 08:00, 12:00, 16:00 and 20:00.</p>
      )}
    </header>
  );
}
