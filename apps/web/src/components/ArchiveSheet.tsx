import type { Market } from "@oddsville/shared";
import { useEffect } from "react";

type Props = {
  markets: Market[];
  onMarket: (marketId: string) => void;
  onClose: () => void;
};

/** Every settled market, newest first. A row opens the market with its bets and proofs. */
export function ArchiveSheet({ markets, onMarket, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="panel sheet" aria-label="Archive">
      <div className="panel-grip" aria-hidden="true" />
      <header className="sheet-head">
        <h2>Archive</h2>
        <button type="button" className="close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9m0-9l-9 9" />
          </svg>
        </button>
      </header>
      <p className="quiet">Settled by code from what happened in town. Void ones were called off.</p>
      {markets.length === 0 ? (
        <p className="quiet">Nothing has resolved yet.</p>
      ) : (
        <ul className="archive">
          {markets.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => onMarket(m.id)}>
                <span className="archive-text">
                  <strong>{m.question}</strong>
                  <span>
                    {m.cancelled ? "Called off" : `Closed Day ${m.closeDay}`}
                    {m.suggestedBy ? `, suggested by ${m.suggestedBy.name}` : ""}
                  </span>
                </span>
                <span className="archive-outcome" data-outcome={m.cancelled ? "void" : m.outcome}>
                  {m.cancelled ? "Void" : m.outcome?.toUpperCase()}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
