import { ServerMessage, type About, type LogEntry, type TownView, type WorldEvent } from "@oddsville/shared";
import { useEffect, useRef, useState } from "react";
import { talksIn, type Talk } from "./describe";

export type Connection = "connecting" | "live" | "offline";

export type TownState = {
  view: TownView | null;
  log: LogEntry[];
  about: About | null;
  talks: Talk[];
  connection: Connection;
};

const KEEP_TALKS = 200;

const socketUrl = () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

/** The live town over the websocket, reconnecting with backoff. New events also go to `onEvents`. */
export function useTown(onEvents: (events: WorldEvent[]) => void): TownState {
  const [state, setState] = useState<TownState>({ view: null, log: [], about: null, talks: [], connection: "connecting" });
  const listener = useRef(onEvents);
  useEffect(() => {
    listener.current = onEvents;
  });

  useEffect(() => {
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let closed = false;

    const connect = () => {
      socket = new WebSocket(socketUrl());
      socket.onopen = () => {
        attempt = 0;
      };
      socket.onmessage = (raw) => {
        const parsed = ServerMessage.safeParse(JSON.parse(String(raw.data)));
        if (!parsed.success) return;
        const message = parsed.data;
        if (message.type === "snapshot") {
          const { log, about, ...view } = message.snapshot;
          const events = log.flatMap((entry) => entry.events).sort((a, b) => a.tick - b.tick);
          setState({ view, log, about: about ?? null, talks: talksIn(events).slice(-KEEP_TALKS), connection: "live" });
        } else if (message.type === "tick") {
          listener.current(message.events);
          setState((s) => {
            const known = new Set(s.talks.map((t) => t.id));
            const fresh = talksIn(message.events).filter((t) => !known.has(t.id));
            return { ...s, view: message.view, talks: [...s.talks, ...fresh].slice(-KEEP_TALKS), connection: "live" };
          });
        } else {
          setState((s) => ({ ...s, log: message.entries }));
        }
      };
      socket.onclose = () => {
        if (closed) return;
        setState((s) => ({ ...s, connection: "offline" }));
        attempt++;
        retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt));
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, []);

  return state;
}

export type EnsResident = { id: string; name: string; named?: boolean; profile: string; records: Record<string, string> };

/** Residents' live ENS records, read again every minute. */
export function useEns(enabled: boolean): Map<string, EnsResident> {
  const [residents, setResidents] = useState(new Map<string, EnsResident>());
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    const read = async () => {
      try {
        const body = (await (await fetch("/ens")).json()) as { residents?: EnsResident[] };
        if (!stop && body.residents) setResidents(new Map(body.residents.map((r) => [r.id, r])));
      } catch {
        // The panel shows what it had; the next read may work.
      }
    };
    void read();
    const timer = setInterval(read, 60_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [enabled]);
  return residents;
}
