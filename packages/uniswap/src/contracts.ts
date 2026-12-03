import { encodeAbiParameters, keccak256, parseAbi, type Address, type Hex } from "viem";
import artifacts from "./artifacts.json" with { type: "json" };

/**
 * Uniswap v4 on Ethereum Sepolia, from https://developers.uniswap.org/contracts/v4/deployments (checked on chain
 * 2026-12-04: code present, both test routers point at this PoolManager). The CREATE2 proxy is the standard
 * deterministic deployer.
 */
export const SEPOLIA_V4 = {
  poolManager: "0xE03A1074c86CFeDd5C142C4F04F1a1536e203543",
  stateView: "0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c",
  swapRouter: "0x9b6b46e2c869aa39918db7f52f5557fe577b6eee",
  liquidityRouter: "0x0c478023803a644c94c4ce1c1e7b9a087e411b0a",
  create2: "0x4e59b44847b379578588920cA78FbF26c0B4956C",
} as const satisfies Record<string, Address>;

const KEY = "(address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)";

export const poolManagerAbi = parseAbi([`function initialize(${KEY} key, uint160 sqrtPriceX96) returns (int24 tick)`]);
export const swapRouterAbi = parseAbi([
  `function swap(${KEY} key, (bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) params, (bool takeClaims, bool settleUsingBurn) testSettings, bytes hookData) payable returns (int256 delta)`,
]);
export const liquidityRouterAbi = parseAbi([
  `function modifyLiquidity(${KEY} key, (int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt) params, bytes hookData) payable returns (int256 delta)`,
]);
export const stateViewAbi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
]);
export const erc20Abi = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
]);
/** How a hook's revert arrives from the PoolManager (ERC-7751), and what our hook says inside it. */
export const revertAbi = parseAbi([
  "error WrappedError(address target, bytes4 selector, bytes reason, bytes details)",
  "error MarketClosed(bytes32 poolId)",
  "error NotTown()",
]);

export const townToken = artifacts.TownToken as { abi: readonly unknown[]; bytecode: Hex };
export const hookArtifact = artifacts.OddsvilleHook as { abi: readonly unknown[]; bytecode: Hex };
export const tokenAbi = parseAbi(["constructor(string name, string symbol, address town)", "function mint(address to, uint256 amount)"]);
export const hookAbi = parseAbi([
  "constructor(address poolManager, address town)",
  `function close(${KEY} key, string hederaRef)`,
  "function closed(bytes32 poolId) view returns (bool)",
  "event MarketShut(bytes32 indexed poolId, string hederaRef)",
]);

export type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

/** v4 names a pool by the hash of its key. */
export const poolIdOf = (key: PoolKey): Hex =>
  keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );

export const etherscanTx = (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`;
export const etherscanAddress = (address: string) => `https://sepolia.etherscan.io/address/${address}`;
