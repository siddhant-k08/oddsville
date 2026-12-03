import {
  AccountId,
  Client,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from "@hiero-ledger/sdk";

export type Submitted = { transactionId: string; consensusTimestamp: string; sequenceNumber: number };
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

export function hederaSubmit(client: Client): Submit {
  return async (topicId, body) => {
    const response = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(body).execute(client);
    const record = await response.getRecord(client);
    const sequence = record.receipt.topicSequenceNumber;
    if (!sequence) throw new Error("Hedera returned no sequence number");
    return {
      transactionId: response.transactionId.toString(),
      consensusTimestamp: record.consensusTimestamp.toString(),
      sequenceNumber: sequence.toNumber(),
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
