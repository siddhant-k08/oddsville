import type { LogEntry } from "@oddsville/shared";
import { useState } from "react";
import { describeEntry } from "../lib/describe";

type Props = { log: LogEntry[]; names: Record<string, string>; live: boolean };

export function ProofChip({ href, label = "Proof" }: { href: string; label?: string }) {
  return (
    <a className="proof-chip" href={href} target="_blank" rel="noreferrer">
      <span className="proof-dot" aria-hidden="true" />
      {label}
    </a>
  );
}

/** The latest messages the town wrote to Hedera, each with its proof. */
export function HederaLog({ log, names, live }: Props) {
  const [open, setOpen] = useState(() => window.matchMedia("(min-width: 820px)").matches);
  const lines = log.flatMap((entry) => describeEntry(entry, names) ?? []).slice(0, 3);
  return (
    <section className="log" aria-label="Hedera log" data-open={open}>
      <div className="log-head">
        <h2>Hedera log</h2>
        <span className="log-live" data-live={live}>
          <span aria-hidden="true" />
          {live ? "Live" : "Offline"}
        </span>
        <button type="button" className="log-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open && (
        <ol className="log-lines">
          {lines.length === 0 && <li className="log-empty">Waiting for the first message to reach consensus.</li>}
          {lines.map((line) => (
            <li key={line.key}>
              <time>{line.time}</time>
              <span>{line.text}</span>
              <ProofChip href={line.url} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
