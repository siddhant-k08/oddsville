/**
 * Live check of the whole pipeline: a throwaway database and topic, two messages through the
 * queue to testnet, then read back from the mirror node. The town's own topics stay clean.
 */
import { listProofLinks, readEvents } from "@oddsville/db";
import { createScratchDb } from "@oddsville/db/testing";
import type { WorldEvent } from "@oddsville/shared";
import { z } from "zod";
import { hederaConfig } from "./config";
import { hashscanTopic } from "./links";
import { createDrainer, recordEvents } from "./pipeline";
import { createTopic, hederaClient, hederaSubmit } from "./submit";

const { operatorId, operatorKey } = hederaConfig(process.env);
const mirror = process.env.HEDERA_MIRROR_URL || "https://testnet.mirrornode.hedera.com";
const Mirrored = z.object({
  messages: z.array(z.object({ consensus_timestamp: z.string(), sequence_number: z.number(), message: z.string() })),
});

const at = { tick: 1, day: 1, minute: 370 };
const stamp = Date.now();
const events: WorldEvent[] = [
  { ...at, id: `smoke-${stamp}-1`, type: "resident_talked", residentId: "mara", to: "dev", location: "bakery", text: "Is the log on?" },
  { ...at, id: `smoke-${stamp}-2`, type: "market_closed", marketId: "smoke" },
];

const scratch = await createScratchDb();
const client = hederaClient(operatorId, operatorKey);
try {
  const topicId = await createTopic(client, "oddsville-smoke");
  console.log(`smoke topic ${hashscanTopic(topicId)}`);
  await recordEvents(scratch.db, events);
  const drain = createDrainer({ db: scratch.db, submit: hederaSubmit(client), topics: { world: topicId, receipts: topicId } });
  const started = Date.now();
  console.log(await drain(), `in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  for (const link of await listProofLinks(scratch.db)) console.log(`${link.feature} ${link.url}`);

  const stored = await readEvents(scratch.db);
  await new Promise((done) => setTimeout(done, 8000));
  const response = await fetch(`${mirror}/api/v1/topics/${topicId}/messages`);
  const { messages } = Mirrored.parse(await response.json());
  const agree = stored.every((s) =>
    messages.some((m) => m.consensus_timestamp === s.consensusTimestamp && m.sequence_number === s.sequenceNumber),
  );
  for (const m of messages) console.log(`mirror #${m.sequence_number} ${m.consensus_timestamp} ${Buffer.from(m.message, "base64")}`);
  console.log(`database matches mirror node: ${agree}`);
  if (!agree) process.exitCode = 1;
} finally {
  client.close();
  await scratch.drop();
}
