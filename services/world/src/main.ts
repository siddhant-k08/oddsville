import { llmFromEnv } from "@oddsville/agents";
import { openDb } from "@oddsville/db";
import { heroScenario, TICK_MS } from "@oddsville/engine";
import { hederaClient, hederaConfig, hederaSubmit, requireTopics } from "@oddsville/hedera";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { askConfig } from "./ask/config";
import { hederaPayer } from "./ask/demo";
import { worldConfig } from "./config";
import { startService, type AskOptions } from "./service";

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

const config = worldConfig(process.env);
const hedera = hederaConfig(process.env);
const topics = requireTopics(hedera.topics);
const database = openDb(config.databaseUrl);
await database.migrate();
const client = hederaClient(hedera.operatorId, hedera.operatorKey);

const { scenario, config: town } = heroScenario(config.seed);

function paidQuestions(): AskOptions | undefined {
  const settings = askConfig(process.env);
  if (!settings) return undefined;
  const { facilitatorUrl, demo, ...price } = settings;
  const loopback = `http://127.0.0.1:${config.port}`;
  return {
    ...price,
    scenario,
    facilitator: new HTTPFacilitatorClient({ url: facilitatorUrl }),
    ...(demo
      ? {
          demo: {
            pay: hederaPayer({ accountId: demo.id, privateKey: demo.key, baseUrl: loopback, asset: price.asset, maxAmount: price.amount }),
            perHour: demo.perHour,
          },
        }
      : {}),
  };
}
const ask = paidQuestions();

const service = await startService({
  db: database.db,
  config: town,
  brain: (usage) => llmFromEnv(process.env, { usage, log }),
  submit: hederaSubmit(client),
  topics,
  port: config.port,
  tickMs: TICK_MS[config.mode],
  ...(ask ? { ask } : {}),
  log,
});
log(`world service on port ${service.port}, ${config.mode} clock, topics ${topics.world} and ${topics.receipts}`);
log(ask ? `paid questions: ${ask.priceLabel} to ${ask.payTo}` : "paid questions are off: X402_PAY_TO is not set");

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
