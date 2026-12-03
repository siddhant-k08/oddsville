import type { WorldEvent } from "@oddsville/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Board } from "./components/Board";
import { HederaLog } from "./components/HederaLog";
import { ResidentPanel, type Asked } from "./components/ResidentPanel";
import { boardMarkets, formatAmount } from "./lib/describe";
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
    const created = new TownWorld(canvas.current, overlay.current, { onSelect: setSelected, reducedMotion });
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
  }, [selected, phone, reducedMotion, view === null]);

  const names = useMemo(() => Object.fromEntries((view?.residents ?? []).map((r) => [r.id, r.name])), [view?.residents]);
  const resident = view?.residents.find((r) => r.id === selected);
  const ask = town.about?.ask;
  const brokerAmount = useBrokerPrice(selected !== null && selected === town.about?.broker);
  const amount = selected === town.about?.broker ? brokerAmount : (ask?.amount ?? null);
  const price = ask?.demo && amount ? `${formatAmount(amount, ask.decimals)} ${ask.symbol}` : null;
  const close = useCallback(() => setSelected(null), []);

  return (
    <div className="shell" data-panel={resident ? "open" : "closed"}>
      <canvas ref={canvas} className="town" aria-label="The town of Oddsville in 3D. Residents are listed as buttons." />
      <div ref={overlay} className="overlay" />
      <div ref={board} className="board-wrap">
        <Board
          clock={view?.clock ?? null}
          tickMs={view?.tickMs ?? 50_000}
          markets={boardMarkets(view?.markets ?? [])}
          prices={view?.prices ?? {}}
          pools={view?.pools ?? {}}
          connection={town.connection}
        />
      </div>
      <HederaLog log={town.log} names={names} live={town.connection === "live"} />
      <div className="view-tools">
        <p>Drag to turn, scroll to zoom</p>
        <button type="button" onClick={() => world.current?.resetView()}>
          Reset view
        </button>
      </div>
      <p className="credit">3D models by Kenney (CC0)</p>
      {resident && view && (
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
            price={price}
            asked={answers[resident.id]}
            onAsked={(asked) => setAnswers((all) => ({ ...all, [resident.id]: asked }))}
            onClose={close}
          />
        </div>
      )}
    </div>
  );
}
