import { llmFromEnv } from "@oddsville/agents";
import { openDb } from "@oddsville/db";
import { heroScenario, TICK_MS } from "@oddsville/engine";
import { hederaClient, hederaConfig, hederaSubmit, requireTopics } from "@oddsville/hedera";
import { worldConfig } from "./config";
import { startService } from "./service";

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

const config = worldConfig(process.env);
const hedera = hederaConfig(process.env);
const topics = requireTopics(hedera.topics);
const database = openDb(config.databaseUrl);
await database.migrate();
const client = hederaClient(hedera.operatorId, hedera.operatorKey);

const service = await startService({
  db: database.db,
  config: heroScenario(config.seed).config,
  brain: (usage) => llmFromEnv(process.env, { usage, log }),
  submit: hederaSubmit(client),
  topics,
  port: config.port,
  tickMs: TICK_MS[config.mode],
  log,
});
log(`world service on port ${service.port}, ${config.mode} clock, topics ${topics.world} and ${topics.receipts}`);

let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  log(`${signal}: stopping`);
  await service.stop();
  client.close();
  await database.close();
  process.exit(0);
}
process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
// The town should survive a week unattended; a stray failure is logged, not fatal.
process.on("unhandledRejection", (error) => log(`unhandled: ${error instanceof Error ? error.stack : String(error)}`));
