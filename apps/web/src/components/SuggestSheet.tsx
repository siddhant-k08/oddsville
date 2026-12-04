import { LocationId, placeName, suggestionQuestion, type Market, type Suggestion, type TownView } from "@oddsville/shared";
import { useEffect, useState } from "react";
import { api, type Me } from "../lib/guest";

type Props = {
  view: TownView;
  me: Me | null;
  token: string | null;
  onPlay: () => void;
  onOpened: (marketId: string) => void;
  onClose: () => void;
};

type Kind = Suggestion["kind"];
const KINDS: { kind: Kind; label: string }[] = [
  { kind: "resident_location", label: "Whereabouts" },
  { kind: "business_open", label: "Opening" },
  { kind: "relationship_status", label: "Couple" },
];
const PLACES = LocationId.options;

/** A visitor's own market: pick a template, its residents and a close day; the Gazette writes it up. */
export function SuggestSheet({ view, me, token, onPlay, onOpened, onClose }: Props) {
  const { clock, residents } = view;
  const days = [clock.day + 1, clock.day + 2, clock.day + 3];
  const closed = view.businesses.filter((b) => !b.open);
  const couples = view.partners ?? [];
  const nameOf = (id: string) => residents.find((r) => r.id === id)?.name ?? id;

  const [kind, setKind] = useState<Kind>("resident_location");
  const [who, setWho] = useState(residents[0]?.id ?? "");
  const [place, setPlace] = useState<LocationId>("city");
  const [owner, setOwner] = useState(closed[0]?.ownerId ?? "");
  const [couple, setCouple] = useState(0);
  const [split, setSplit] = useState(false);
  const [closeDay, setCloseDay] = useState(days[0] ?? clock.day + 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<Market | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pair = couples[couple];
  const suggestion: Suggestion | null =
    kind === "resident_location"
      ? who
        ? { kind, residentId: who, location: place, closeDay }
        : null
      : kind === "business_open"
        ? owner
          ? { kind, residentId: owner, closeDay }
          : null
        : pair
          ? { kind, a: pair[0], b: pair[1], status: split ? "rivals" : "partners", closeDay }
          : null;
  const business = closed.find((b) => b.ownerId === owner)?.location;
  const question = suggestion ? suggestionQuestion(suggestion, nameOf, business) : null;

  async function send() {
    if (!suggestion) return;
    setBusy(true);
    setError(null);
    try {
      const { market } = await api<{ market: Market }>("/guest/suggest", { method: "POST", token, body: suggestion });
      setOpened(market);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The Gazette did not take it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="panel sheet" aria-label="Suggest a market">
      <div className="panel-grip" aria-hidden="true" />
      <header className="sheet-head">
        <h2>Suggest a market</h2>
        <button type="button" className="close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9m0-9l-9 9" />
          </svg>
        </button>
      </header>
      <p className="quiet">Pick a question about the town. Code settles it from what happens; the Gazette writes the headline and opening odds.</p>

      {opened ? (
        <section className="bet" aria-live="polite">
          <h3>The Gazette opened it</h3>
          <p className="suggest-headline">{opened.headline}</p>
          <p className="quiet">
            {opened.question} Opens at {Math.round(opened.openingProbability * 100)}% yes. Its Uniswap pool is ready in a few minutes.
          </p>
          <button type="button" className="ask-button" onClick={() => onOpened(opened.id)}>
            See your market
          </button>
        </section>
      ) : !me ? (
        <section className="bet">
          <h3>Get a guest wallet first</h3>
          <p className="ask-hint">Markets carry the name of whoever suggested them. Get 100 test ODD, free, to join.</p>
          <button type="button" className="ask-button" onClick={onPlay}>
            Get 100 test ODD
          </button>
        </section>
      ) : (
        <section className="bet" aria-busy={busy}>
          <div className="choice kinds" role="radiogroup" aria-label="Kind of market">
            {KINDS.map((k) => (
              <button key={k.kind} type="button" role="radio" aria-checked={kind === k.kind} onClick={() => setKind(k.kind)}>
                {k.label}
              </button>
            ))}
          </div>

          {kind === "resident_location" && (
            <div className="suggest-fields">
              <label>
                Who
                <select value={who} onChange={(e) => setWho(e.target.value)}>
                  {residents.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Where
                <select value={place} onChange={(e) => setPlace(e.target.value as LocationId)}>
                  {PLACES.map((p) => (
                    <option key={p} value={p}>
                      {placeName(p)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {kind === "business_open" &&
            (closed.length === 0 ? (
              <p className="quiet">Every business in town is already open.</p>
            ) : (
              <div className="suggest-fields">
                <label>
                  Whose business
                  <select value={owner} onChange={(e) => setOwner(e.target.value)}>
                    {closed.map((b) => (
                      <option key={b.ownerId} value={b.ownerId}>
                        {nameOf(b.ownerId)}'s {b.location}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ))}
          {kind === "relationship_status" &&
            (couples.length === 0 ? (
              <p className="quiet">Nobody in town is a couple right now.</p>
            ) : (
              <div className="suggest-fields">
                <label>
                  Which couple
                  <select value={couple} onChange={(e) => setCouple(Number(e.target.value))}>
                    {couples.map(([a, b], i) => (
                      <option key={`${a}|${b}`} value={i}>
                        {nameOf(a)} and {nameOf(b)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="choice" role="radiogroup" aria-label="Asks whether they">
                  <button type="button" role="radio" aria-checked={!split} onClick={() => setSplit(false)}>
                    Stay together
                  </button>
                  <button type="button" role="radio" aria-checked={split} onClick={() => setSplit(true)}>
                    Split up
                  </button>
                </div>
              </div>
            ))}

          <div className="choice amounts" role="radiogroup" aria-label="Closes at the end of">
            {days.map((d) => (
              <button key={d} type="button" role="radio" aria-checked={closeDay === d} onClick={() => setCloseDay(d)}>
                Day {d}
              </button>
            ))}
          </div>

          {question && <p className="bet-preview">{question}</p>}
          {error && (
            <p className="ask-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="ask-button" disabled={busy || !suggestion} onClick={send}>
            {busy ? "The Gazette is writing it up" : "Open this market"}
          </button>
          <p className="ask-hint">One suggestion a day. At most three visitor markets are open at once.</p>
        </section>
      )}
    </aside>
  );
}
