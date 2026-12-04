/** Copies the compiled contracts the town needs at runtime out of Foundry's build folder. */
import { readFileSync, writeFileSync } from "node:fs";

const out = new URL("../../../contracts/out/", import.meta.url);
const pick = (file: string, name: string) => {
  const json = JSON.parse(readFileSync(new URL(`${file}/${name}.json`, out), "utf8")) as { abi: unknown; bytecode: { object: string } };
  return { abi: json.abi, bytecode: json.bytecode.object };
};
const artifacts = {
  TownToken: pick("TownToken.sol", "TownToken"),
  OddsvilleHook: pick("OddsvilleHook.sol", "OddsvilleHook"),
  MarketBook: pick("MarketBook.sol", "MarketBook"),
  SharePool: pick("SharePool.sol", "SharePool"),
};
writeFileSync(new URL("./artifacts.json", import.meta.url), `${JSON.stringify(artifacts, null, 1)}\n`);
console.log("wrote packages/uniswap/src/artifacts.json");
