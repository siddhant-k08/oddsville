/**
 * Creates the world and receipts topics if .env does not have them yet. Safe to run again.
 * With --deploy it makes fresh ones for another environment and leaves .env alone;
 * add a name (world, receipts or ledger) to make only that one.
 */
import { addProofLink, openDb } from "@oddsville/db";
import { readFileSync, writeFileSync } from "node:fs";
import { hederaConfig } from "./config";
import { setEnvValue } from "./env-file";
import { hashscanTopic, NETWORK } from "./links";
import { createTopic, hederaClient } from "./submit";

const envFile = new URL("../../../.env", import.meta.url);
const { operatorId, operatorKey, topics } = hederaConfig(process.env);
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");

const database = openDb(databaseUrl);
await database.migrate();
const client = hederaClient(operatorId, operatorKey);
const forDeploy = process.argv.includes("--deploy");
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));

const wanted = [
  { name: "world", key: "HCS_WORLD_TOPIC_ID", memo: "oddsville-world" },
  { name: "receipts", key: "HCS_RECEIPTS_TOPIC_ID", memo: "oddsville-receipts" },
  { name: "ledger", key: "HCS_LEDGER_TOPIC_ID", memo: "oddsville-ledger" },
] as const;

try {
  for (const { name, key, memo } of wanted.filter((t) => only.length === 0 || only.includes(t.name))) {
    let topicId = forDeploy ? undefined : topics[name];
    if (!topicId) {
      topicId = await createTopic(client, memo);
      // Written at once, so a later failure cannot lose a topic that was paid for.
      if (!forDeploy) writeFileSync(envFile, setEnvValue(readFileSync(envFile, "utf8"), key, topicId));
    }
    await addProofLink(database.db, { feature: "hcs_topic", network: NETWORK, ref: topicId, url: hashscanTopic(topicId) });
    console.log(`${memo}: ${topicId} ${hashscanTopic(topicId)}`);
  }
} finally {
  client.close();
  await database.close();
}
