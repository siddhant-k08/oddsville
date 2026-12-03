import {
  AccountId,
  Client,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from "@hiero-ledger/sdk";

export type Submitted = {
  transactionId: string;
  consensusTimestamp: string;
  sequenceNumber: number;
  /** What the sender paid, in tinybars. */
  fee?: string;
};
/** Sends one message to a topic and returns once Hedera has agreed on it. */
export type Submit = (topicId: string, body: string) => Promise<Submitted>;

export function hederaClient(operatorId: string, operatorKey: string): Client {
  const client = Client.forTestnet().setOperator(
    AccountId.fromString(operatorId),
    PrivateKey.fromStringECDSA(operatorKey),
  );
  client.setRequestTimeout(30_000);
  return client;
}

/**
 * Sends messages paid for by the client's account. An agent writing to the town's topics with its
 * own money also needs the topic's submit key.
 */
export function hederaSubmit(client: Client, topicKey?: string): Submit {
  const signer = topicKey ? PrivateKey.fromStringECDSA(topicKey) : undefined;
  return async (topicId, body) => {
    const message = new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(body);
    const ready = signer ? await message.freezeWith(client).sign(signer) : message;
    const response = await ready.execute(client);
    const record = await response.getRecord(client);
    const sequence = record.receipt.topicSequenceNumber;
    if (!sequence) throw new Error("Hedera returned no sequence number");
    return {
      transactionId: response.transactionId.toString(),
      consensusTimestamp: record.consensusTimestamp.toString(),
      sequenceNumber: sequence.toNumber(),
      fee: record.transactionFee.toTinybars().toString(),
    };
  };
}

/** Only the operator can write to the topic, so only the town speaks on it. */
export async function createTopic(client: Client, memo: string): Promise<string> {
  const operatorKey = client.operatorPublicKey;
  if (!operatorKey) throw new Error("the Hedera client has no operator");
  const response = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(operatorKey).execute(client);
  const { topicId } = await response.getReceipt(client);
  if (!topicId) throw new Error("Hedera returned no topic id");
  return topicId.toString();
}
