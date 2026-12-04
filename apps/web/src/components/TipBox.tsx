import type { DemoTipReply, Market, PublicResident } from "@oddsville/shared";
import { useState } from "react";
import { capitalise, percent } from "../lib/describe";
import { ProofChip } from "./HederaLog";

type Props = {
  resident: PublicResident;
  markets: Market[];
  prices: Record<string, number>;
  /** The price label, or null when this town sells nothing from the page. */
  price: string | null;
  token: string | null;
  funded: boolean;
  /** The resident's `oddsville.tips` record from ENS, as JSON. */
  record: string | undefined;
  onPlay: () => void;
  /** The market to start on, when the visitor came from its sheet. */
  start?: string | null;
};

type TipRecord = { sold: number; right: number; wrong: number; refunded: number };

function readRecord(raw: string | undefined): TipRecord | undefined {
  try {
    const parsed = JSON.parse(raw ?? "") as Partial<TipRecord>;
    return typeof parsed.sold === "number" ? { sold: parsed.sold, right: parsed.right ?? 0, wrong: parsed.wrong ?? 0, refunded: parsed.refunded ?? 0 } : undefined;
  } catch {
    return undefined;
  }
}

function recordLine(name: string, record: TipRecord | undefined): string {
  if (!record || record.sold === 0) return `${name} has not sold a tip yet.`;
  const judged = record.right + record.wrong;
  if (judged === 0) return `${name} has sold ${record.sold}; none judged yet.`;
  return `${name} called ${record.right} of ${judged} right. Read from ENS, checked by code.`;
}

/** Buy a resident's sealed YES or NO call on one market. A wrong call refunds the visitor in ODD. */
export function TipBox({ resident, markets, prices, price, token, funded, record, onPlay, start = null }: Props) {
  const open = markets.filter((m) => m.status === "open");
  const [chosen, setChosen] = useState<string | null>(start ?? open[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tip, setTip] = useState<{ reply: DemoTipReply; question: string } | null>(null);
  const marketId = open.some((m) => m.id === chosen) ? chosen : (open[0]?.id ?? null);

  async function buy() {
    if (!marketId || !token) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/demo/tip", {
        method: "POST",
        headers: { "content-type": "application/json", "x-guest-token": token },
        body: JSON.stringify({ residentId: resident.id, marketId }),
        signal: AbortSignal.timeout(170_000),
      });
      const body = (await response.json()) as DemoTipReply | { error?: string };
      if (!response.ok || !("call" in body)) {
        setError("error" in body && body.error ? `${capitalise(body.error, "")}.` : "The tip did not go through. Try again.");
        return;
      }
      setTip({ reply: body, question: open.find((m) => m.id === marketId)?.question ?? "" });
    } catch {
      setError("No tip within three minutes. Hedera may be slow; try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ask tip" aria-busy={busy}>
      <h3>Buy {resident.name}'s tip</h3>
      <p className="ask-hint tip-record">{recordLine(resident.name, readRecord(record))}</p>
      {open.length === 0 ? (
        <p className="quiet">No market is open right now. Tips are sold on open markets.</p>
      ) : (
        <>
          <div className="tip-markets" role="radiogroup" aria-label="Market">
            {open.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={m.id === marketId} disabled={busy} onClick={() => setChosen(m.id)}>
                <span>{m.question}</span>
                <strong>{percent(prices[m.id] ?? m.openingProbability)}</strong>
              </button>
            ))}
          </div>
          {error && (
            <p className="ask-error" role="alert">
              {error}
            </p>
          )}
          <p className="ask-hint">
            {resident.name} gives a YES or NO call and a reason, and may knowingly sell a wrong one. It is sealed on Hedera before you see it. If
            the call is wrong, you get 10 ODD back.
          </p>
          {!funded ? (
            <button type="button" className="ask-button" onClick={onPlay}>
              Get 100 test ODD to buy tips
            </button>
          ) : (
            <button type="button" className="ask-button" disabled={busy || !price || !marketId} onClick={() => void buy()}>
              {busy ? "Sealing on Hedera" : price ? `Buy ${resident.name}'s call for ${price}` : "Tips are closed"}
            </button>
          )}
        </>
      )}
      {tip && (
        <div className="tip-card" aria-live="polite">
          <p className="answer-question">{tip.question}</p>
          <p className="tip-call" data-call={tip.reply.call}>
            {tip.reply.call.toUpperCase()}
          </p>
          <blockquote>{tip.reply.reason}</blockquote>
          <div className="answer-proof">
            <ProofChip href={tip.reply.receipt.url} label="Sealed call" />
            <ProofChip href={tip.reply.payment.url} label="Payment" />
          </div>
          <p className="ask-hint">The seal opens when the market settles. A wrong call sends 10 ODD to your wallet.</p>
        </div>
      )}
    </section>
  );
}
