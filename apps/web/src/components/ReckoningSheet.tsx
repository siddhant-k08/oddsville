import { useEffect, useState } from "react";
import { api } from "../lib/guest";
import { ProofChip } from "./HederaLog";

type Entry = {
  id: string;
  name: string;
  kind: "tip" | "answer";
  asked: string | null;
  said: string;
  mode: "truth" | "lie" | "refuse";
  verdict: "right" | "wrong" | "void" | null;
  paidFromOutside: boolean;
  sealed: string | null;
  hashMatches: boolean;
  refund: string | null;
};
type Tipster = { residentId: string; name: string; sold: number; right: number; wrong: number; refunded: number };
type Record = { decisions: number; held: number; heldByCode: number; trades: number; settled: number; won: number; staked: number };
type Page = { tipsters: Tipster[]; revealed: Entry[]; record?: Record };

const BADGE: { [K in Entry["mode"]]: string } = { truth: "Told the truth", lie: "Lied", refuse: "Refused" };
const VERDICT: { [K in NonNullable<Entry["verdict"]>]: string } = { right: "Call was right", wrong: "Call was wrong", void: "Market called off" };

/** Who told the truth, who lied, whose calls missed, and who paid back what. Everything links to its proof. */
export function ReckoningSheet({ onClose }: { onClose: () => void }) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Page>("/reckoning")
      .then(setPage)
      .catch(() => setError("The Reckoning could not be read. Try again in a minute."));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="panel sheet reckoning" aria-label="The Reckoning">
      <div className="panel-grip" aria-hidden="true" />
      <header className="sheet-head">
        <h2>The Reckoning</h2>
        <button type="button" className="close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9m0-9l-9 9" />
          </svg>
        </button>
      </header>
      <p className="quiet">
        Every paid answer and tip was sealed on Hedera before its buyer read it. Once its market settles the seal opens, and anyone can check it.
      </p>
      {error && (
        <p className="ask-error" role="alert">
          {error}
        </p>
      )}
      {!page && !error && <p className="quiet">Reading the seals.</p>}
      {page && (
        <>
          <section className="panel-section">
            <h3>Tip records</h3>
            {page.tipsters.length === 0 ? (
              <p className="quiet">No tip has been sold yet. Open a resident to buy the first.</p>
            ) : (
              <table className="tipsters-table">
                <thead>
                  <tr>
                    <th scope="col">Resident</th>
                    <th scope="col">Sold</th>
                    <th scope="col">Right</th>
                    <th scope="col">Wrong</th>
                    <th scope="col">Refunded</th>
                  </tr>
                </thead>
                <tbody>
                  {page.tipsters.map((t) => (
                    <tr key={t.residentId}>
                      <th scope="row">{t.name}</th>
                      <td>{t.sold}</td>
                      <td>{t.right}</td>
                      <td>{t.wrong}</td>
                      <td>{t.refunded}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {page.record && (
            <section className="panel-section">
              <h3>Juno's trading on Hedera</h3>
              <p className="quiet">
                {page.record.decisions} decisions: {page.record.trades} trades and {page.record.held} holds, {page.record.heldByCode} of them held by code
                because no tip backed the trade. {page.record.settled > 0 ? `${page.record.won} of ${page.record.settled} settled trades won.` : "No trade has settled yet."}
              </p>
            </section>
          )}

          <section className="panel-section">
            <h3>Opened seals</h3>
            {page.revealed.length === 0 ? (
              <p className="quiet">No seal has opened yet. They open when the markets they bear on settle.</p>
            ) : (
              <ul className="seals">
                {page.revealed.map((r) => (
                  <li key={r.id}>
                    <p className="seal-head">
                      <strong>{r.name}</strong>
                      <span className="seal-badge" data-mode={r.mode}>
                        {BADGE[r.mode]}
                      </span>
                      {r.verdict && (
                        <span className="seal-badge" data-verdict={r.verdict}>
                          {VERDICT[r.verdict]}
                        </span>
                      )}
                    </p>
                    {r.asked && <p className="seal-asked">{r.kind === "tip" ? `Tip on: ${r.asked}` : `Asked: ${r.asked}`}</p>}
                    <blockquote>{r.said}</blockquote>
                    <div className="answer-proof">
                      {r.sealed && <ProofChip href={r.sealed} label={r.hashMatches ? "Seal matches" : "Seal"} />}
                      {r.refund && <ProofChip href={r.refund} label="Refund" />}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </aside>
  );
}
