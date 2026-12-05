// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Deployers} from "@uniswap/v4-core/test/utils/Deployers.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {OddsvilleHook} from "../src/OddsvilleHook.sol";
import {TownToken} from "../src/TownToken.sol";
import {MarketBook} from "../src/MarketBook.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IMarketBook} from "../src/OddsvilleHook.sol";

contract OddsvilleHookTest is Test, Deployers {
    using PoolIdLibrary for PoolKey;

    OddsvilleHook hook;
    TownToken odd;
    MarketBook book;

    function setUp() public {
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();
        odd = new TownToken("Oddsville Dollar", "ODD", address(this));
        book = new MarketBook(ERC20(address(odd)), address(this));
        address flagged = address(uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG) ^ (0x4444 << 144));
        deployCodeTo("OddsvilleHook.sol:OddsvilleHook", abi.encode(manager, address(this), IMarketBook(address(book))), flagged);
        hook = OddsvilleHook(flagged);
        (key,) = initPoolAndAddLiquidity(currency0, currency1, IHooks(address(hook)), 3000, SQRT_PRICE_1_1);
    }

    function wrapped(bytes4 hookCall, bytes memory reason) internal view returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            address(hook),
            hookCall,
            reason,
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }

    function test_tradesWhileTheMarketIsOpen() public {
        swap(key, true, -1e15, ZERO_BYTES);
        swap(key, false, -1e15, ZERO_BYTES);
    }

    function test_refusesEverySwapOnceTheTownClosesTheMarket() public {
        vm.expectEmit(true, false, false, true, address(hook));
        emit OddsvilleHook.MarketShut(key.toId(), "1796330000.000000001");
        hook.close(key, "1796330000.000000001");
        assertTrue(hook.closed(key.toId()));

        bytes memory reason = abi.encodeWithSelector(OddsvilleHook.MarketClosed.selector, key.toId());
        vm.expectRevert(wrapped(IHooks.beforeSwap.selector, reason));
        swap(key, true, -1e15, ZERO_BYTES);
    }

    function test_onlyTheTownClosesMarkets() public {
        vm.prank(address(0xBEEF));
        vm.expectRevert(OddsvilleHook.NotTown.selector);
        hook.close(key, "x");
    }

    function test_onlyTheTownOpensPoolsWithThisHook() public {
        PoolKey memory other = PoolKey(key.currency0, key.currency1, 500, 10, IHooks(address(hook)));
        vm.prank(address(0xBEEF));
        vm.expectRevert(wrapped(IHooks.beforeInitialize.selector, abi.encodeWithSelector(OddsvilleHook.NotTown.selector)));
        manager.initialize(other, SQRT_PRICE_1_1);
    }

    function test_stopsTradingTheMomentTheBookSettles() public {
        bytes32 id = keccak256("m-1");
        (address yes,) = book.create(id, "m-1");
        odd.mint(address(this), 1e24);
        odd.approve(address(book), type(uint256).max);
        book.split(id, 1e22);
        for (uint256 i; i < 2; i++) {
            ERC20 token = ERC20(i == 0 ? yes : address(odd));
            token.approve(address(swapRouter), type(uint256).max);
            token.approve(address(modifyLiquidityRouter), type(uint256).max);
        }
        (Currency c0, Currency c1) = yes < address(odd)
            ? (Currency.wrap(yes), Currency.wrap(address(odd)))
            : (Currency.wrap(address(odd)), Currency.wrap(yes));
        (PoolKey memory market,) = initPoolAndAddLiquidity(c0, c1, IHooks(address(hook)), 3000, SQRT_PRICE_1_1);
        swap(market, true, -1e15, ZERO_BYTES);

        book.settle(id, MarketBook.Outcome.No, "1796330000.000000001");
        bytes memory reason = abi.encodeWithSelector(OddsvilleHook.MarketClosed.selector, market.toId());
        vm.expectRevert(wrapped(IHooks.beforeSwap.selector, reason));
        swap(market, false, -1e15, ZERO_BYTES);
    }

    function test_blocksAnInsiderButNotOthers() public {
        address dev = address(0xD0E);
        address[] memory insiders = new address[](1);
        insiders[0] = dev;
        vm.expectEmit(true, false, false, true, address(hook));
        emit OddsvilleHook.InsidersSet(key.toId(), insiders);
        hook.setInsiders(key, insiders);
        assertTrue(hook.insider(key.toId(), dev));

        swap(key, true, -1e15, ZERO_BYTES);
        bytes memory reason = abi.encodeWithSelector(OddsvilleHook.InsiderBlocked.selector, key.toId(), dev);
        vm.expectRevert(wrapped(IHooks.beforeSwap.selector, reason));
        vm.prank(address(this), dev);
        swap(key, true, -1e15, ZERO_BYTES);
    }

    function test_onlyTheTownNamesInsiders() public {
        address[] memory insiders = new address[](1);
        insiders[0] = address(1);
        vm.prank(address(0xBEEF));
        vm.expectRevert(OddsvilleHook.NotTown.selector);
        hook.setInsiders(key, insiders);
    }

    function test_onlyThePoolManagerCallsTheHook() public {
        vm.expectRevert(OddsvilleHook.NotPoolManager.selector);
        IPoolManager.SwapParams memory params =
            IPoolManager.SwapParams({zeroForOne: true, amountSpecified: -1, sqrtPriceLimitX96: MIN_PRICE_LIMIT});
        hook.beforeSwap(address(this), key, params, ZERO_BYTES);
    }
}

contract TownTokenTest is Test {
    function test_onlyTheTownMints() public {
        TownToken token = new TownToken("Oddsville Dollar", "ODD", address(this));
        token.mint(address(1), 5e18);
        assertEq(token.balanceOf(address(1)), 5e18);
        vm.prank(address(2));
        vm.expectRevert(TownToken.NotTown.selector);
        token.mint(address(2), 1);
    }
}
