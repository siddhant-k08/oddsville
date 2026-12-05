import { Destination, type DemoAskReply, type Market, type PublicResident } from "@oddsville/shared";
import { useEffect, useId, useState, type FormEvent } from "react";
import { capitalise, honestyLabel, marketsAbout, overheard, percent, timeOf, type Talk } from "../lib/describe";
import { placeName } from "../lib/map";
import type { EnsResident } from "../lib/useTown";
import { api } from "../lib/guest";
import { portraitOf } from "../town/world";
import { ProofChip } from "./HederaLog";
import { TipBox } from "./TipBox";

export type Asked = { question: string; reply: DemoAskReply };

type Props = {
  resident: PublicResident;
  names: Record<string, string>;
  markets: Market[];
  prices: Record<string, number>;
  talks: Talk[];
  ens: EnsResident | undefined;
  ensParent: string | null;
  /** The price label, or null when this town takes no paid questions from the page. */
  price: string | null;
  asked: Asked | undefined;
  onAsked: (asked: Asked) => void;
  onClose: () => void;
  /** The visitor's guest token, when this newcomer is theirs to whisper to. */
  whisperToken: string | null;
  /** The resident's own Hedera account, when they have one. Only they sell tips. */
  hederaAccount: string | null;
  /** The visitor's guest wallet: a wrong tip is refunded to it. */
  guestToken: string | null;
  funded: boolean;
  onPlay: () => void;
  /** The market the tip box starts on, when the visitor came from its sheet. */
  tipMarket?: string | null;
};

const PROMPTS: Record<string, string> = {
  dev: "Are you leaving for the city?",
  mara: "Will the bakery open on time?",
  juno: "What do you know about Dev?",
  wren: "What will the Gazette print next?",
  priya: "Is your brother keeping a secret?",
  hollis: "Who is behind on rent?",
};

export function ResidentPanel(props: Props) {
  const { resident, names, markets, prices, talks, ens, ensParent, price, asked, onAsked, onClose, whisperToken, hederaAccount, guestToken, funded, onPlay, tipMarket } = props;
  const about = marketsAbout(markets, resident.id);
  const heard = overheard(talks, resident.id);
  // A newcomer's ENS name takes a few minutes after they move in.
  const ensName = ensParent && (!resident.by || ens?.named) ? `${resident.id}.${ensParent}` : null;
  const record = (key: string) => ens?.records[`oddsville.${key}`];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="panel" aria-label={`${resident.name}'s profile`}>
      <div className="panel-grip" aria-hidden="true" />
      <header className="panel-head">
        <img className="portrait" src={portraitOf(resident.id, resident.look)} alt="" width={72} height={72} />
        <div className="panel-who">
          <h2>{resident.name}</h2>
          <p className="panel-job">{resident.job}</p>
          {resident.by && <p className="panel-by">Newcomer, brought by {resident.by}</p>}
          {ensName && (
            <a className="panel-ens" href={ens?.profile ?? `https://sepolia.app.ens.domains/${ensName}`} target="_blank" rel="noreferrer">
              {ensName}
            </a>
          )}
          {hederaAccount && (
            <a className="panel-ens" href={`https://hashscan.io/testnet/account/${hederaAccount}`} target="_blank" rel="noreferrer">
              Hedera account {hederaAccount}
            </a>
          )}
        </div>
        <button type="button" className="close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9m0-9l-9 9" />
          </svg>
        </button>
      </header>

      <dl className="stats">
        <div>
          <dt>Coins</dt>
          <dd>{resident.money}</dd>
        </div>
        <div>
          <dt>{ensName ? "Mood" : "Now at"}</dt>
          <dd>{ensName ? capitalise(record("mood"), "Unknown") : placeName(resident.location)}</dd>
        </div>
        <div>
          <dt>Honesty</dt>
          <dd>{honestyLabel(record("honesty"))}</dd>
        </div>
      </dl>
      <p className="panel-note">
        At {placeName(resident.location)}.{ensName && " Mood and honesty are read live from ENS."}
      </p>

      <section className="panel-section">
        <h3>Odds about {resident.name}</h3>
        {about.length === 0 ? (
          <p className="quiet">No market is about {resident.name} yet.</p>
        ) : (
          <ul className="odds-list">
            {about.map((m) => {
              const yes = m.status === "resolved" ? (m.outcome === "yes" ? 1 : 0) : (prices[m.id] ?? m.openingProbability);
              return (
                <li key={m.id}>
                  <span>{m.question}</span>
                  <strong className={yes >= 0.5 ? "up" : "down"}>{m.status === "resolved" ? m.outcome?.toUpperCase() : percent(yes)}</strong>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="panel-section">
        <h3>Overheard</h3>
        {heard.length === 0 ? (
          <p className="quiet">Nothing overheard yet.</p>
        ) : (
          <ul className="heard">
            {heard.map((t) => (
              <li key={t.id}>
                <span className="heard-meta">
                  {names[t.from] ?? t.from} to {names[t.to] ?? t.to}, {timeOf(t.minute)}
                </span>
                <q>{t.text}</q>
              </li>
            ))}
          </ul>
        )}
      </section>

      {whisperToken && <SendBox key={`send-${resident.id}`} resident={resident} token={whisperToken} />}
      {whisperToken && <WhisperBox key={resident.id} name={resident.name} token={whisperToken} />}
      {hederaAccount ? (
        <TipBox
          key={resident.id}
          resident={resident}
          markets={markets}
          prices={prices}
          price={price}
          token={guestToken}
          funded={funded}
          record={record("tips")}
          onPlay={onPlay}
          start={tipMarket ?? null}
        />
      ) : (
        <>
          <AskBox resident={resident} price={price} onAsked={onAsked} />
          {asked && <AnswerCard asked={asked} />}
        </>
      )}
    </aside>
  );
}

/** The owner tells their newcomer where to go. The city is not offered: whether they go there can be bet on. */
function SendBox({ resident, token }: { resident: PublicResident; token: string }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(to: Destination | null) {
    setBusy(true);
    setNote(null);
    try {
      await api("/guest/send", { method: "POST", token, body: { to } });
      setNote({ ok: true, text: to ? `${resident.name} is heading to ${placeName(to)}.` : `${resident.name} is free again.` });
    } catch (error) {
      setNote({ ok: false, text: error instanceof Error ? error.message : "That did not go through." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ask send" aria-busy={busy}>
      <h3>Send {resident.name} somewhere</h3>
      <div className="places">
        {Destination.options.map((to) => (
          <button key={to} type="button" aria-pressed={resident.sentTo === to} disabled={busy} onClick={() => void send(to)}>
            {placeName(to)}
          </button>
        ))}
      </div>
      {resident.sentTo && (
        <button type="button" className="send-free" disabled={busy} onClick={() => void send(null)}>
          Let {resident.name} decide again
        </button>
      )}
      {note && (
        <p className={note.ok ? "ask-hint" : "ask-error"} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}
      <p className="ask-hint">They walk there and stay about six town hours (half an hour for you). The city is off limits, since people bet on it.</p>
    </section>
  );
}

/** The visitor's private line to the newcomer they brought: they hear it as a voice nobody else hears. */
function WhisperBox({ name, token }: { name: string; token: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const field = useId();

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      await api("/guest/whisper", { method: "POST", token, body: { text } });
      setNote({ ok: true, text: `${name} heard you. Nobody else did.` });
      setText("");
    } catch (error) {
      setNote({ ok: false, text: error instanceof Error ? error.message : "The whisper did not go through." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="ask whisper" onSubmit={send} aria-busy={busy}>
      <h3>
        <label htmlFor={field}>Whisper to {name}</label>
      </h3>
      <textarea id={field} value={text} maxLength={160} rows={2} placeholder="Keep an eye on the bakery" disabled={busy} onChange={(e) => setText(e.target.value)} />
      {note && (
        <p className={note.ok ? "ask-hint" : "ask-error"} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}
      <p className="ask-hint">Only {name} hears it, as a voice in their head, and they may act on it. Once an hour.</p>
      <button type="submit" className="ask-button" disabled={busy || text.trim().length < 3}>
        {busy ? "Whispering" : "Whisper"}
      </button>
    </form>
  );
}

function AskBox({ resident, price, onAsked }: { resident: PublicResident; price: string | null; onAsked: (asked: Asked) => void }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useId();
  const hint = useId();

  async function ask(e: FormEvent) {
    e.preventDefault();
    const text = question.trim();
    if (!text) {
      setError(`Write a question for ${resident.name} first.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/demo/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ residentId: resident.id, question: text }),
        signal: AbortSignal.timeout(170_000),
      });
      const body = (await response.json()) as DemoAskReply | { error?: string };
      if (!response.ok || !("answer" in body)) {
        setError("error" in body && body.error ? `${capitalise(body.error, "")}.` : "The question did not go through. Try again.");
        return;
      }
      onAsked({ question: text, reply: body });
      setQuestion("");
    } catch {
      setError("No answer within three minutes. Hedera may be slow; try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="ask" onSubmit={ask} aria-busy={busy}>
      <h3>
        <label htmlFor={field}>Ask {resident.name} a question</label>
      </h3>
      <textarea
        id={field}
        value={question}
        maxLength={280}
        rows={2}
        placeholder={PROMPTS[resident.id] ?? "What have you heard today?"}
        aria-describedby={hint}
        aria-invalid={error ? true : undefined}
        disabled={busy || !price}
        onChange={(e) => setQuestion(e.target.value)}
      />
      {error && (
        <p className="ask-error" role="alert">
          {error}
        </p>
      )}
      <p className="ask-hint" id={hint}>
        {resident.name} can tell the truth, lie or refuse. A fingerprint of the answer goes on Hedera before you read it, so a lie can be
        proven later.{price ? " The town's demo wallet pays." : " Paid questions are closed on this town."}
      </p>
      <p className="ask-own">
        <a href="https://github.com/siddhant-k08/oddsville/blob/main/PAY.md" target="_blank" rel="noreferrer">
          Pay from your own Hedera wallet
        </a>
      </p>
      <button type="submit" className="ask-button" disabled={busy || !price}>
        {busy ? "Waiting for Hedera" : price ? `Ask ${resident.name} for ${price}` : "Asking is closed"}
      </button>
    </form>
  );
}

function AnswerCard({ asked }: { asked: Asked }) {
  return (
    <section className="answer" aria-live="polite">
      <p className="answer-question">You asked: {asked.question}</p>
      <blockquote>{asked.reply.answer}</blockquote>
      <div className="answer-proof">
        <ProofChip href={asked.reply.receipt.url} label="Answer receipt" />
        <ProofChip href={asked.reply.payment.url} label="Payment" />
      </div>
    </section>
  );
}
