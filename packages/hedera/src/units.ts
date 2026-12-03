export const HBAR_ASSET = "0.0.0";
export const USDC_TESTNET = "0.0.429274";

const DECIMALS: Record<string, number> = { [HBAR_ASSET]: 8, [USDC_TESTNET]: 6 };

/** Turns a price such as "0.10" into the asset's smallest units, without floating point. */
export function toBaseUnits(price: string, asset: string): string {
  const decimals = DECIMALS[asset];
  if (decimals === undefined) throw new Error(`unknown payment asset ${asset}`);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(price);
  const fraction = match?.[2] ?? "";
  if (!match || fraction.length > decimals) throw new Error(`bad price ${price} for ${asset}`);
  const units = BigInt(`${match[1]}${fraction.padEnd(decimals, "0")}`);
  if (units === 0n) throw new Error("the price must be above zero");
  return units.toString();
}

/** The reverse: smallest units as a readable amount. */
export function fromBaseUnits(units: string, asset: string): string {
  const decimals = DECIMALS[asset];
  if (decimals === undefined) throw new Error(`unknown payment asset ${asset}`);
  const digits = units.padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return `${digits.slice(0, -decimals)}${fraction ? `.${fraction}` : ""}`;
}

export function assetDecimals(asset: string): number {
  const decimals = DECIMALS[asset];
  if (decimals === undefined) throw new Error(`unknown payment asset ${asset}`);
  return decimals;
}

export const assetName =(asset: string): string => (asset === HBAR_ASSET ? "HBAR" : "USDC");
