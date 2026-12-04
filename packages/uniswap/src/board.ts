/** The leaderboard: what each player made by trading, residents and visitors on one board. */

export type Player = { address: string; name: string; kind: "resident" | "visitor" };
export type Standing = Player & { rank: number; profit: number; dollars: number };
type Amounts = Map<string, Map<string, bigint>>;

const tokens = (units: bigint) => Number(units / 10n ** 12n) / 1e6;

/**
 * Profit is what a player holds now minus what the town gave them, each asset at today's value: the dollar at 1,
 * a YES share at its market's value (the pool price, then 1 or 0 once resolved, 0.5 if called off) and a NO share
 * (asset `${id}:no`) at one minus that. Untouched gifts are worth nothing either way.
 */
export function standings(players: Player[], held: Amounts, given: Amounts, values: Record<string, number>): Standing[] {
  const rows = players.map((player) => {
    const key = player.address.toLowerCase();
    const now = held.get(key) ?? new Map<string, bigint>();
    const gifts = given.get(key) ?? new Map<string, bigint>();
    const assets = new Set([...now.keys(), ...gifts.keys()]);
    let profit = 0;
    for (const asset of assets) {
      const value = asset === "odd" ? 1 : asset.endsWith(":no") ? 1 - (values[asset.slice(0, -3)] ?? 1) : (values[asset] ?? 0);
      profit += tokens((now.get(asset) ?? 0n) - (gifts.get(asset) ?? 0n)) * value;
    }
    return { ...player, profit: Math.round(profit * 100) / 100, dollars: tokens(now.get("odd") ?? 0n) };
  });
  rows.sort((a, b) => b.profit - a.profit || a.name.localeCompare(b.name));
  return rows.map((row, i) => ({ ...row, rank: i + 1 }));
}
