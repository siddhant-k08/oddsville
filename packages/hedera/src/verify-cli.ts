/**
 * Proves one paid answer from the public mirror node alone:
 * `pnpm verify:receipt <questionId> [receiptsTopicId]`
 */
import { hashscanTransaction } from "./links";
import { readMirror, verifyReceipt, type MirrorMessage } from "./verify";

const [questionId, topicId = process.env.HCS_RECEIPTS_TOPIC_ID] = process.argv.slice(2);
if (!questionId || !topicId) throw new Error("usage: pnpm verify:receipt <questionId> [receiptsTopicId]");
const mirror = process.env.HEDERA_MIRROR_URL || "https://testnet.mirrornode.hedera.com";

const messages: MirrorMessage[] = [];
let path: string | null = `/api/v1/topics/${topicId}/messages?limit=100&order=asc`;
while (path) {
  const response: Response = await fetch(`${mirror}${path}`);
  if (!response.ok) throw new Error(`mirror node replied ${response.status}`);
  const page = (await response.json()) as { messages: MirrorMessage[]; links?: { next: string | null } };
  messages.push(...page.messages);
  path = page.links?.next ?? null;
}

const verdict = verifyReceipt(readMirror(messages), questionId);
if (!verdict.ok) {
  console.log(`not proven: ${verdict.reason}`);
  process.exit(1);
}
console.log(`proven: ${verdict.residentId} answered "${verdict.answer}" and committed to it being: ${verdict.mode}`);
console.log(`committed ${hashscanTransaction(verdict.committedAt)}`);
console.log(`revealed  ${hashscanTransaction(verdict.revealedAt)}`);
