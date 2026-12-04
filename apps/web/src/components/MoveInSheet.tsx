import { checkNewcomerName, checkPersonality, JOBS, LOOKS, MAX_NEWCOMERS, type JobId, type Look, type PublicResident } from "@oddsville/shared";
import { useEffect, useState } from "react";
import { api, type Me } from "../lib/guest";
import { portraitOf } from "../town/world";

type Props = {
  residents: PublicResident[];
  me: Me | null;
  token: string | null;
  onPlay: () => void;
  onArrived: (residentId: string) => void;
  onClose: () => void;
};

/** A visitor's own resident: a name, a job, one line about them and a look. A model writes the rest. */
export function MoveInSheet({ residents, me, token, onPlay, onArrived, onClose }: Props) {
  const newcomers = residents.filter((r) => r.by);
  const mine = me ? newcomers.find((r) => r.by === me.name) : undefined;
  const taken = new Set(newcomers.map((r) => r.look));
  const [name, setName] = useState("");
  const [job, setJob] = useState<JobId>("barista");
  const [personality, setPersonality] = useState("");
  const [look, setLook] = useState<Look>(LOOKS.find((l) => !taken.has(l)) ?? LOOKS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [arrived, setArrived] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const nameCheck = name ? checkNewcomerName(name) : null;
  const lineCheck = personality ? checkPersonality(personality) : null;
  const ready = nameCheck?.ok && lineCheck?.ok;

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const { residentId } = await api<{ residentId: string }>("/guest/move-in", { method: "POST", token, body: { name, job, personality, look } });
      setArrived(residentId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "They could not move in. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const full = newcomers.length >= MAX_NEWCOMERS;

  return (
    <aside className="panel sheet" aria-label="Move in">
      <div className="panel-grip" aria-hidden="true" />
      <header className="sheet-head">
        <h2>Move someone in</h2>
        <button type="button" className="close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9m0-9l-9 9" />
          </svg>
        </button>
      </header>
      <p className="quiet">
        Your resident walks, talks, gossips and bets on the town's markets like everyone else, and answers paid questions. You choose who they are; an AI writes
        their traits, goals and one secret.
      </p>

      {arrived ? (
        <section className="bet" aria-live="polite">
          <h3>{name.charAt(0).toUpperCase() + name.slice(1).toLowerCase()} moved in</h3>
          <p className="quiet">They start at home and keep the town's hours, so they may be asleep for now. Their first trading money arrives within a minute.</p>
          <button type="button" className="ask-button" onClick={() => onArrived(arrived)}>
            Meet them
          </button>
        </section>
      ) : !me ? (
        <section className="bet">
          <h3>Get a guest wallet first</h3>
          <p className="ask-hint">Newcomers carry the name of whoever brought them. Get 100 test ODD, free, to join.</p>
          <button type="button" className="ask-button" onClick={onPlay}>
            Get 100 test ODD
          </button>
        </section>
      ) : mine ? (
        <section className="bet">
          <h3>You brought {mine.name}</h3>
          <p className="quiet">Each visitor moves one resident in.</p>
          <button type="button" className="ask-button" onClick={() => onArrived(mine.id)}>
            See {mine.name}
          </button>
        </section>
      ) : full ? (
        <p className="quiet">Oddsville has room for {MAX_NEWCOMERS} newcomers and they are all here. Check back later.</p>
      ) : (
        <section className="bet" aria-busy={busy}>
          <div className="suggest-fields">
            <label>
              Name
              <input className="text-field" value={name} maxLength={12} autoComplete="off" onChange={(e) => setName(e.target.value)} placeholder="Ada" />
              {nameCheck && !nameCheck.ok && <span className="field-hint">{nameCheck.reason}</span>}
            </label>
            <label>
              Job
              <select value={job} onChange={(e) => setJob(e.target.value as JobId)}>
                {JOBS.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              In one line, who are they?
              <input
                className="text-field"
                value={personality}
                maxLength={100}
                autoComplete="off"
                onChange={(e) => setPersonality(e.target.value)}
                placeholder="A retired sailor who trusts nobody"
              />
              {lineCheck && !lineCheck.ok && <span className="field-hint">{lineCheck.reason}</span>}
            </label>
          </div>
          <div className="looks" role="radiogroup" aria-label="Look">
            {LOOKS.map((l) => (
              <button key={l} type="button" role="radio" aria-checked={look === l} aria-label={l.replace("character-", "Character ")} onClick={() => setLook(l)}>
                <img src={portraitOf("", l)} alt="" width={52} height={52} />
              </button>
            ))}
          </div>
          {error && (
            <p className="ask-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="ask-button" disabled={busy || !ready} onClick={send}>
            {busy ? "Writing their story" : "Move them in"}
          </button>
          <p className="ask-hint">One per visitor. At most {MAX_NEWCOMERS} newcomers live in town at once.</p>
        </section>
      )}
    </aside>
  );
}
