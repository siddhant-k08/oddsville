// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/// @notice The part of the MarketBook the hook reads.
interface IMarketBook {
    function tradable(address token) external view returns (bool);
}

/// @title OddsvilleHook
/// @notice Guards the town's prediction market pools. Only the town opens pools with this hook, and once the
/// town closes a market (after its closing event reaches consensus on Hedera) every swap in it reverts. Swaps also
/// revert as soon as the MarketBook settles the market behind either side of the pool.
contract OddsvilleHook is IHooks {
    using PoolIdLibrary for PoolKey;

    error NotPoolManager();
    error NotTown();
    error MarketClosed(PoolId poolId);
    /// @notice An agent the market is about may not trade it (the town's Insider Gate).
    error InsiderBlocked(PoolId poolId, address trader);
    error HookNotImplemented();

    /// @param hederaRef The consensus timestamp of the HCS message that closed the market in the town.
    event MarketShut(PoolId indexed poolId, string hederaRef);
    event InsidersSet(PoolId indexed poolId, address[] insiders);

    IPoolManager public immutable poolManager;
    address public immutable town;
    IMarketBook public immutable book;
    mapping(PoolId => bool) public closed;
    /// @notice The wallets of the agents each market is about, as their ENS names give them.
    mapping(PoolId => mapping(address => bool)) public insider;

    constructor(IPoolManager _poolManager, address _town, IMarketBook _book) {
        poolManager = _poolManager;
        town = _town;
        book = _book;
        Hooks.validateHookPermissions(IHooks(address(this)), permissions());
    }

    function permissions() public pure returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: true,
            afterInitialize: false,
            beforeAddLiquidity: false,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: false,
            afterRemoveLiquidity: false,
            beforeSwap: true,
            afterSwap: false,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    /// @notice Stops all trading in a market. It cannot be reopened.
    function close(PoolKey calldata key, string calldata hederaRef) external {
        if (msg.sender != town) revert NotTown();
        PoolId id = key.toId();
        closed[id] = true;
        emit MarketShut(id, hederaRef);
    }

    /// @notice Names the wallets that may not trade a market because the market is about them.
    function setInsiders(PoolKey calldata key, address[] calldata insiders) external {
        if (msg.sender != town) revert NotTown();
        PoolId id = key.toId();
        for (uint256 i; i < insiders.length; i++) {
            insider[id][insiders[i]] = true;
        }
        emit InsidersSet(id, insiders);
    }

    function beforeInitialize(address sender, PoolKey calldata, uint160) external view onlyPoolManager returns (bytes4) {
        if (sender != town) revert NotTown();
        return IHooks.beforeInitialize.selector;
    }

    function beforeSwap(address, PoolKey calldata key, IPoolManager.SwapParams calldata, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolId id = key.toId();
        if (closed[id] || !book.tradable(Currency.unwrap(key.currency0)) || !book.tradable(Currency.unwrap(key.currency1))) {
            revert MarketClosed(id);
        }
        // Routers hide who is trading, so the gate binds the account that signed the transaction. An insider could
        // trade from a wallet the town does not know; the gate binds the identity published on their ENS name.
        // solhint-disable-next-line avoid-tx-origin
        if (insider[id][tx.origin]) revert InsiderBlocked(id, tx.origin);
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }

    // Everything below is switched off by the address flags and never called.

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeRemoveLiquidity(address, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function afterSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, BalanceDelta, bytes calldata)
        external
        pure
        returns (bytes4, int128)
    {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }
}
