/** Reads a resident from ENS with nothing but a standard library: `pnpm ens:read mara [key...]` */
import { createPublicClient, http } from "viem";
import { normalize } from "viem/ens";
import { sepolia } from "viem/chains";
import { LIVE_KEYS } from "./records";

const [label = "mara", ...keys] = process.argv.slice(2);
const parent = process.env.ENS_PARENT_NAME || "oddsville.eth";
const name = normalize(label.endsWith(".eth") ? label : `${label}.${parent}`);
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });

console.log(`${name} at block ${await client.getBlockNumber()}`);
console.log(`  addr: ${await client.getEnsAddress({ name })}`);
const wanted = keys.length > 0 ? keys : ["description", "agent-endpoint[web]", "oddsville.hedera", ...LIVE_KEYS];
for (const key of wanted) console.log(`  ${key}: ${await client.getEnsText({ name, key })}`);
