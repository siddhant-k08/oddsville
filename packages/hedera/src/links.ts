export const NETWORK = "hedera-testnet";

/** Confirmed in a browser. HashScan serves these with status 404, so do not check them by status. */
export const hashscanTransaction = (ref: string): string => `https://hashscan.io/testnet/transaction/${ref}`;
export const hashscanAccount = (accountId: string): string => `https://hashscan.io/testnet/account/${accountId}`;
export const hashscanTopic = (topicId: string): string => `https://hashscan.io/testnet/topic/${topicId}`;
