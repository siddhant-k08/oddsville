import { encodeAbiParameters, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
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
  "function transfer(address to, uint256 amount) returns (bool)",
]);
/** How a hook's revert arrives from the PoolManager (ERC-7751), and what our hook says inside it. */
export const revertAbi = parseAbi([
  "error WrappedError(address target, bytes4 selector, bytes reason, bytes details)",
  "error MarketClosed(bytes32 poolId)",
  "error InsiderBlocked(bytes32 poolId, address trader)",
  "error NotTown()",
]);

export const townToken = artifacts.TownToken as { abi: readonly unknown[]; bytecode: Hex };
export const hookArtifact = artifacts.OddsvilleHook as { abi: readonly unknown[]; bytecode: Hex };
export const tokenAbi = parseAbi(["constructor(string name, string symbol, address town)", "function mint(address to, uint256 amount)"]);
export const bookArtifact = artifacts.MarketBook as { abi: readonly unknown[]; bytecode: Hex };
/** MarketBook outcomes, in the contract's enum order. */
export const OUTCOME = { open: 0, yes: 1, no: 2, void: 3 } as const;
export const bookAbi = parseAbi([
  "constructor(address odd, address town)",
  "function create(bytes32 marketId, string name) returns (address yes, address no)",
  "function split(bytes32 marketId, uint256 amount)",
  "function merge(bytes32 marketId, uint256 amount)",
  "function settle(bytes32 marketId, uint8 outcome, string hederaRef)",
  "function redeem(bytes32 marketId, address account) returns (uint256 paid)",
  "function payout(bytes32 marketId, address account) view returns (uint256)",
  "function outcomeOf(bytes32 marketId) view returns (uint8)",
  "function markets(bytes32 marketId) view returns (address yes, address no, uint8 outcome)",
  "event MarketCreated(bytes32 indexed marketId, string name, address yes, address no)",
  "event Settled(bytes32 indexed marketId, uint8 outcome, string hederaRef)",
  "event Redeemed(bytes32 indexed marketId, address indexed account, uint256 payout)",
  "error UnknownMarket(bytes32 marketId)",
  "error MarketExists(bytes32 marketId)",
  "error AlreadySettled(bytes32 marketId)",
  "error NotSettled(bytes32 marketId)",
]);
/**
 * The book's id for a town market: the hash of the run's namespace and the town's id, e.g. "season-2/m-12".
 * Every town numbers its markets from m-1, so the namespace keeps the live town, local runs and rehearsals apart.
 */
export const bookIdOf = (marketId: string, namespace: string): Hex => keccak256(toHex(`${namespace}/${marketId}`));
export const poolArtifact = artifacts.SharePool as { abi: readonly unknown[]; bytecode: Hex };
export const poolAbi = parseAbi([
  "constructor(address odd, address book, address town)",
  "function open(bytes32 marketId, uint256 yesAmount, uint256 oddAmount)",
  "function price(bytes32 marketId) view returns (uint256)",
  "function pools(bytes32 marketId) view returns (address yes, uint256 yesReserve, uint256 oddReserve)",
  "function buyYes(bytes32 marketId, uint256 oddIn, uint256 minOut) returns (uint256 out)",
  "function sellYes(bytes32 marketId, uint256 yesIn, uint256 minOut) returns (uint256 out)",
  "event Swapped(bytes32 indexed marketId, address indexed account, bool boughtYes, uint256 amountIn, uint256 amountOut, uint256 priceAfter)",
]);
export const hookAbi = parseAbi([
  "constructor(address poolManager, address town, address book)",
  `function close(${KEY} key, string hederaRef)`,
  "function closed(bytes32 poolId) view returns (bool)",
  `function setInsiders(${KEY} key, address[] insiders)`,
  "function insider(bytes32 poolId, address trader) view returns (bool)",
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
