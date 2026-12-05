import { ReckoningSheet } from "./components/ReckoningSheet";
import { firstVisit, GuideSheet } from "./components/GuideSheet";
import type { WorldEvent } from "@oddsville/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Board } from "./components/Board";
import { HederaLog } from "./components/HederaLog";
import { ArchiveSheet } from "./components/ArchiveSheet";
import { MarketSheet } from "./components/MarketSheet";
import { MoveInSheet } from "./components/MoveInSheet";
import { SuggestSheet } from "./components/SuggestSheet";
import { ResidentPanel, type Asked } from "./components/ResidentPanel";
import { WalletSheet } from "./components/WalletSheet";
import { archivedMarkets, boardMarkets, formatAmount } from "./lib/describe";
import { useGuest } from "./lib/guest";
import { useEns, useTown } from "./lib/useTown";
import { TownWorld } from "./town/world";

const PHONE = "(max-width: 819px)";

/** `?time=21:10` pins the light to that time of day, for screenshots and recordings. */
const pinnedMinute = (() => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(new URLSearchParams(location.search).get("time") ?? "");
  return match ? Math.min(1439, Number(match[1]) * 60 + Number(match[2])) : null;
})();

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const change = () => setMatches(list.matches);
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, [query]);
  return matches;
}

/** The broker sets their own price; everyone else charges the town's. */
function useBrokerPrice(active: boolean): string | null {
  const [amount, setAmount] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    let stop = false;
    fetch("/broker")
      .then((r) => r.json() as Promise<{ price?: { amount?: string }; quiet?: boolean }>)
      .then((body) => !stop && setAmount(body.quiet ? null : (body.price?.amount ?? null)))
      .catch(() => !stop && setAmount(null));
    return () => {
      stop = true;
    };
  }, [active]);
  return amount;
}

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const world = useRef<TownWorld | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** The market a tip was asked for from its sheet, so the resident's tip box starts on it. */
  const [tipMarket, setTipMarket] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ kind: "market"; id: string } | { kind: "wallet" } | { kind: "suggest" } | { kind: "archive" } | { kind: "move-in" } | { kind: "guide" } | { kind: "reckoning" } | null>(() => (firstVisit() ? { kind: "guide" } : null));
  const guest = useGuest();
  const [answers, setAnswers] = useState<Record<string, Asked>>({});
  const phone = useMedia(PHONE);
  const reducedMotion = useMedia("(prefers-reduced-motion: reduce)");

  const onEvents = useCallback((events: WorldEvent[]) => {
    for (const e of events) if (e.type === "resident_talked") world.current?.say(e.residentId, e.text);
  }, []);
  const town = useTown(onEvents);
  const ens = useEns(Boolean(town.about?.ens));
  const view = town.view;

  useEffect(() => {
    if (!canvas.current || !overlay.current) return;
    const pick = (id: string) => {
      setSheet(null);
      setTipMarket(null);
      setSelected(id);
    };
    const created = new TownWorld(canvas.current, overlay.current, { onSelect: pick, reducedMotion });
    world.current = created;
    // Lets a developer make residents talk from the console while checking the layout.
    if (import.meta.env.DEV) Object.assign(window, { town: created });
    return () => {
      created.dispose();
      world.current = null;
    };
  }, [reducedMotion]);

  useEffect(() => {
    if (!view || !world.current) return;
    world.current.setTickMs(view.tickMs);
    world.current.setResidents(view.residents);
    world.current.setClock(pinnedMinute ?? view.clock.minute);
  }, [view, reducedMotion]);

  useEffect(() => world.current?.select(selected), [selected, reducedMotion]);

  // Keep the town centred in the space the board and the panel leave free.
  useEffect(() => {
    const measure = () => {
      const top = board.current ? board.current.getBoundingClientRect().bottom : 0;
      const sheet = panel.current?.getBoundingClientRect();
      const free = { top: top + (phone ? 4 : 10), right: !phone && sheet ? window.innerWidth - sheet.left : 0, bottom: phone ? 76 : 44, left: 0 };
      // On a phone the sheet slides over the town: it moves up, but keeps its size.
      if (phone && sheet) world.current?.setInsets({ ...free, bottom: window.innerHeight - sheet.top }, free);
      else world.current?.setInsets(free);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const el of [board.current, panel.current, document.body]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [selected, sheet, phone, reducedMotion, view === null]);

  const names = useMemo(() => Object.fromEntries((view?.residents ?? []).map((r) => [r.id, r.name])), [view?.residents]);
  const resident = view?.residents.find((r) => r.id === selected);
  const ask = town.about?.ask;
  const brokerAmount = useBrokerPrice(selected !== null && selected === town.about?.broker);
  const amount = selected === town.about?.broker ? brokerAmount : (ask?.amount ?? null);
  const price = ask?.demo && amount ? `${formatAmount(amount, ask.decimals)} ${ask.symbol}` : null;
  const close = useCallback(() => setSelected(null), []);
  const closeSheet = useCallback(() => setSheet(null), []);
  const openMarket = (id: string) => {
    setSelected(null);
    setSheet({ kind: "market", id });
  };
  const openWallet = () => {
    setSelected(null);
    setSheet({ kind: "wallet" });
  };
  const openSuggest = () => {
    setSelected(null);
    setSheet({ kind: "suggest" });
  };
  const openArchive = () => {
    setSelected(null);
    setSheet({ kind: "archive" });
  };
  const openGuide = () => {
    setSelected(null);
    setSheet({ kind: "guide" });
  };
  const openReckoning = () => {
    setSelected(null);
    setSheet({ kind: "reckoning" });
  };
  const openMoveIn = () => {
    setSelected(null);
    setSheet({ kind: "move-in" });
  };
  const meet = (id: string) => {
    setSheet(null);
    setSelected(id);
  };
  const archived = useMemo(() => archivedMarkets(view?.markets ?? []), [view?.markets]);
  const sheetMarket = sheet?.kind === "market" ? view?.markets.find((m) => m.id === sheet.id) : undefined;
  const questions = useMemo(() => Object.fromEntries((view?.markets ?? []).map((m) => [m.id, m.question])), [view?.markets]);

  return (
    <div className="shell" data-panel={resident || sheet ? "open" : "closed"}>
      <canvas
        ref={canvas}
        className="town"
        aria-label="The town of Oddsville in 3D. Drag or use WASD and the arrow keys to move, Q and E to turn, plus and minus to zoom. Residents are listed as buttons."
      />
      <div ref={overlay} className="overlay" />
      <div ref={board} className="board-wrap">
        <Board
          clock={view?.clock ?? null}
          tickMs={view?.tickMs ?? 50_000}
          markets={boardMarkets(view?.markets ?? [])}
          archived={archived.length}
          prices={view?.prices ?? {}}
          pools={view?.pools ?? {}}
          connection={town.connection}
          me={guest.me}
          onMarket={openMarket}
          onWallet={openWallet}
          onSuggest={openSuggest}
          onArchive={openArchive}
          onMoveIn={openMoveIn}
          onGuide={openGuide}
          onReckoning={openReckoning}
        />
      </div>
      <HederaLog log={town.log} names={names} live={town.connection === "live"} />
      <div className="view-tools">
        <p>Drag to move, right-drag to turn, scroll to zoom, WASD to fly</p>
        <button type="button" onClick={() => world.current?.resetView()}>
          Reset view
        </button>
      </div>
      <p className="credit">3D models by Kenney (CC0)</p>
      {sheet && view && (sheet.kind !== "market" || sheetMarket) && (
        <div ref={panel} className="panel-wrap">
          {sheet.kind === "reckoning" ? (
            <ReckoningSheet onClose={closeSheet} />
          ) : sheet.kind === "guide" ? (
            <GuideSheet onPlay={openWallet} onMoveIn={openMoveIn} onClose={closeSheet} />
          ) : sheet.kind === "move-in" ? (
            <MoveInSheet residents={view.residents} me={guest.me} token={guest.token} onPlay={openWallet} onArrived={meet} onClose={closeSheet} />
          ) : sheet.kind === "archive" ? (
            <ArchiveSheet markets={archived} onMarket={openMarket} onClose={closeSheet} />
          ) : sheet.kind === "suggest" ? (
            <SuggestSheet view={view} me={guest.me} token={guest.token} onPlay={openWallet} onOpened={openMarket} onClose={closeSheet} />
          ) : sheet.kind === "wallet" ? (
            <WalletSheet me={guest.me} token={guest.token} questions={questions} claim={guest.claim} onMe={guest.setMe} onClose={closeSheet} />
          ) : sheetMarket ? (
            <MarketSheet
              key={sheetMarket.id}
              market={sheetMarket}
              price={view.prices?.[sheetMarket.id]}
              pool={view.pools?.[sheetMarket.id]}
              me={guest.me}
              token={guest.token}
              onBet={(result) => guest.setMe(result.me)}
              onPlay={openWallet}
              onClose={closeSheet}
              tipsters={view.residents.filter((r) => town.about?.accounts?.[r.id]).map((r) => ({ id: r.id, name: r.name }))}
              onTip={(residentId) => {
                setTipMarket(sheetMarket.id);
                setSheet(null);
                setSelected(residentId);
              }}
            />
          ) : null}
        </div>
      )}
      {!sheet && resident && view && (
        <div ref={panel} className="panel-wrap">
          <ResidentPanel
            key={resident.id}
            resident={resident}
            names={names}
            markets={view.markets}
            prices={view.prices ?? {}}
            talks={town.talks}
            ens={ens.get(resident.id)}
            ensParent={town.about?.ens?.parent ?? null}
            hederaAccount={town.about?.accounts?.[resident.id] ?? null}
            guestToken={guest.token}
            funded={Boolean(guest.me?.funded)}
            onPlay={openWallet}
            tipMarket={tipMarket}
            price={price}
            asked={answers[resident.id]}
            onAsked={(asked) => setAnswers((all) => ({ ...all, [resident.id]: asked }))}
            onClose={close}
            whisperToken={resident.by && guest.me && resident.by === guest.me.name ? guest.token : null}
          />
        </div>
      )}
    </div>
  );
}
