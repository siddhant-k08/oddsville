import { addProofLink, markRefunded, tipsToRefund, type Db, type Receipt } from "@oddsville/db";
import { hashscanTransaction, NETWORK } from "@oddsville/hedera";
import type { Town } from "../town";

/** What a web visitor gets back for a tip that missed: ODD to bet with, in their guest wallet. */
export const GUEST_REFUND = 10n * 10n ** 18n;

type Options = {
  db: Db;
  town: Pick<Town, "recordTipRefund">;
  /** Our own demo wallet: its tips are refunded to the visitor's guest wallet, never to itself. */
  demoPayer?: string | undefined;
  /** Sends the price back from the resident's own Hedera account. Returns the transaction id. */
  refundUsdc: (residentId: string, to: string, amount: bigint) => Promise<string>;
  /** Mints ODD to a guest wallet on Sepolia. Returns the transaction hash. */
  refundOdd?: (address: `0x${string}`, amount: bigint) => Promise<string>;
  /** Told of every refund once the money has moved, for whoever keeps books on it. */
  onRefund?: (refund: { residentId: string; to: string; amount: string; asset: string; ref: string }) => Promise<void>;
  log: (message: string) => void;
};

const ACCOUNT = /^0\.0\.\d+$/;

/** Pays back every tip that missed or whose market was called off, once, and puts each refund on Hedera. */
export function createRefunder({ db, town, demoPayer, refundUsdc, refundOdd, onRefund, log }: Options) {
  async function refund(tip: Receipt) {
    if (!tip.marketId) return;
    const fromDemo = tip.payer === demoPayer;
    let sent: { to: string; amount: string; asset: string; ref: string } | undefined;
    if (fromDemo && tip.guestAddress && refundOdd) {
      const ref = await refundOdd(tip.guestAddress as `0x${string}`, GUEST_REFUND);
      sent = { to: tip.guestAddress, amount: GUEST_REFUND.toString(), asset: "ODD", ref };
    } else if (!fromDemo && tip.payer && ACCOUNT.test(tip.payer)) {
      const ref = await refundUsdc(tip.residentId, tip.payer, BigInt(tip.amount));
      sent = { to: tip.payer, amount: tip.amount, asset: tip.asset, ref };
      await addProofLink(db, { feature: "tip_refund", network: NETWORK, ref, url: hashscanTransaction(ref) });
    }
    if (!sent) {
      // Our own money with nowhere else to go: noted so it is not tried again.
      await markRefunded(db, tip.questionId, "none: paid by the town");
      return;
    }
    await markRefunded(db, tip.questionId, sent.ref);
    await town.recordTipRefund({ questionId: tip.questionId, residentId: tip.residentId, marketId: tip.marketId, ...sent });
    await onRefund?.({ residentId: tip.residentId, ...sent }).catch((error: unknown) => log(`tips: could not book the refund ${sent.ref}: ${String(error)}`));
    log(`tips: refunded ${tip.questionId} by ${tip.residentId} to ${sent.to}: ${sent.ref}`);
  }

  return {
    async run() {
      for (const tip of await tipsToRefund(db)) {
        try {
          await refund(tip);
        } catch (error) {
          log(`tips: could not refund ${tip.questionId}: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`);
        }
      }
    },
  };
}
