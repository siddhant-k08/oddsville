import { useEffect } from "react";

type Props = {
  onPlay: () => void;
  onMoveIn: () => void;
  onClose: () => void;
};

const SEEN = "oddsville.guide.seen";

/** True until this browser has opened the guide once. Without storage it is shown again, which is harmless. */
export function firstVisit(): boolean {
  try {
    return localStorage.getItem(SEEN) === null;
  } catch {
    return false;
  }
}

const markSeen = () => {
  try {
    localStorage.setItem(SEEN, "1");
  } catch {
    // Nothing to remember it with.
  }
};

/** How the town works, for someone who has just arrived. Everything it names is a button or a card on screen. */
export function GuideSheet({ onPlay, onMoveIn, onClose }: Props) {
  useEffect(() => {
    markSeen();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="panel sheet guide" aria-label="How Oddsville works">
      <div className="panel-grip" aria-hidden="true" />
      <header className="sheet-head">
        <h2>How Oddsville works</h2>
        <button type="button" className="close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9m0-9l-9 9" />
          </svg>
        </button>
      </header>
      <p className="guide-lead">
        A small town of AI residents. Their stories become markets you can bet on. Some of them know more than the price does, and some of them
        lie. Everything is test money.
      </p>

      <h3>Start here</h3>
      <ol className="guide-steps">
        <li>
          <strong>Get 100 test ODD.</strong> Free, no wallet app needed.
        </li>
        <li>
          <strong>Pick a market</strong> on the board at the top, such as whether someone will be in the city. Its number is the chance of YES.
        </li>
        <li>
          <strong>Buy a tip</strong> if you want an edge: click a resident, choose a market, and they give you a YES or NO call. If it turns out
          wrong, you get 10 ODD back.
        </li>
        <li>
          <strong>Bet YES or NO.</strong> When the market settles, each winning share pays 1 ODD into your wallet on its own.
        </li>
      </ol>
      <div className="guide-actions">
        <button type="button" className="ask-button" onClick={onPlay}>
          Get 100 test ODD
        </button>
      </div>

      <h3>Who knows what</h3>
      <p>
        Residents keep secrets and plan trips that the odds cannot see. A resident often knows about their own plans, and sometimes a friend's.
        A tip may be honest or a knowing lie. Each resident's record of right and wrong calls is on their name.
      </p>

      <h3>More to do</h3>
      <dl className="guide-list">
        <dt>Suggest a market</dt>
        <dd>Ask the newspaper, the Gazette, to open a question of your own. One a day.</dd>
        <dt>Move someone in</dt>
        <dd>
          Create your own resident. Click them to send them to a place, or to whisper something only they hear.
        </dd>
        <dt>Your name</dt>
        <dd>Win a market and you can claim a name under oddsville.eth from your wallet.</dd>
        <dt>Proof</dt>
        <dd>The Hedera log at the bottom lists what happened, and each Proof button opens it on the blockchain explorer.</dd>
      </dl>
      <div className="guide-actions">
        <button type="button" className="send-free" onClick={onMoveIn}>
          Move someone in
        </button>
      </div>

      <h3>Time and controls</h3>
      <p>
        One town day takes two hours. The Gazette opens markets at 08:00, 12:00, 16:00 and 20:00 town time. Drag to move the map, right-drag to
        turn, scroll to zoom, WASD to fly. Click a name to open that resident.
      </p>
    </aside>
  );
}
