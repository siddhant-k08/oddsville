import { useCallback, useEffect, useState } from "react";

/** The secret that is this browser's guest wallet. Whoever holds it controls the wallet's test money. */
const KEY = "oddsville.guestToken";

function read(): string | null {
  try {
    const token = localStorage.getItem(KEY);
    return token && /^[0-9a-f]{64}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

function create(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  try {
    localStorage.setItem(KEY, token);
  } catch {
    // Without storage the wallet lasts as long as the page.
  }
  return token;
}

export type Me = {
  address: string;
  name: string;
  funded: boolean;
  dollars: number;
  /** YES and NO shares held, by market. */
  shares: Record<string, { yes: number; no: number }>;
  rank: number | null;
  profit: number;
  canClaim: boolean;
};
export type Row = { rank: number; name: string; kind: "resident" | "visitor"; profit: number; you: boolean };
export type Board = { top: Row[]; you: Row | null; players: number };
export type TradeRow = { who: string; kind: "resident" | "visitor"; side: "yes" | "no"; amount: number; priceAfter: number; url: string };
export type BetResult = { hash: string; url: string; priceAfter: number; me: Me };

export class ApiError extends Error {}

export async function api<T>(
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; token?: string | null; headers?: Record<string, string> } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...init.headers };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.token) headers["x-guest-token"] = init.token;
  const response = await fetch(path, {
    method: init.method ?? "GET",
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new ApiError(body.error ?? "Something went wrong. Try again.");
  return body;
}

/** This browser's guest wallet: whether it exists, what it holds, and what it can do. */
export function useGuest() {
  const [token, setToken] = useState<string | null>(read);
  const [me, setMe] = useState<Me | null>(null);

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      setMe(await api<Me>("/guest/me", { token }));
    } catch {
      // Not claimed yet, or the town is waking up; the chip shows the claim button.
      setMe(null);
    }
  }, [token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const claim = useCallback(
    async (name: string) => {
      const own = token ?? read() ?? create();
      // The wallet appears once it holds money, not before.
      const next = await api<Me>("/guest/claim", { method: "POST", token: own, body: name.trim() ? { name } : {} });
      setToken(own);
      setMe(next);
      return next;
    },
    [token],
  );

  return { token, me, setMe, refresh, claim };
}
