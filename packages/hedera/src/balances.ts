import { z } from "zod";
import { HBAR_ASSET } from "./units";

const Account = z.object({
  balance: z.object({ balance: z.number(), tokens: z.array(z.object({ token_id: z.string(), balance: z.number() })) }),
});

export type Balances = { tinybars: bigint; funds: bigint };

/** What an account holds, from the public mirror node: HBAR for fees and the asset it trades in. */
export async function readBalances(
  mirror: string,
  accountId: string,
  asset: string,
  send: (url: string) => Promise<Response> = (url) => fetch(url, { signal: AbortSignal.timeout(10_000) }),
): Promise<Balances> {
  const response = await send(`${mirror}/api/v1/accounts/${accountId}?transactions=false`);
  if (!response.ok) throw new Error(`mirror node replied ${response.status}`);
  const { balance } = Account.parse(await response.json());
  const tinybars = BigInt(balance.balance);
  const held = balance.tokens.find((t) => t.token_id === asset)?.balance ?? 0;
  return { tinybars, funds: asset === HBAR_ASSET ? tinybars : BigInt(held) };
}
