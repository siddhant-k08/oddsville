// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {MarketBook} from "../src/MarketBook.sol";
import {SharePool} from "../src/SharePool.sol";
import {ShareToken} from "../src/ShareToken.sol";
import {TownToken} from "../src/TownToken.sol";

contract SharePoolTest is Test {
    TownToken odd;
    MarketBook book;
    SharePool pool;
    ShareToken yes;
    ShareToken no;
    bytes32 constant ID = keccak256("m-1");
    address juno = address(0x10);

    function setUp() public {
        odd = new TownToken("Oddsville Dollar", "ODD", address(this));
        book = new MarketBook(ERC20(address(odd)), address(this));
        pool = new SharePool(ERC20(address(odd)), book, address(this));
        (address y, address n) = book.create(ID, "m-1");
        yes = ShareToken(y);
        no = ShareToken(n);
        odd.mint(address(this), 10_000 ether);
        odd.approve(address(book), type(uint256).max);
        odd.approve(address(pool), type(uint256).max);
        book.split(ID, 1_000 ether);
        yes.approve(address(pool), type(uint256).max);
        pool.open(ID, 400 ether, 280 ether); // 70% yes

        odd.mint(juno, 100 ether);
        vm.startPrank(juno);
        odd.approve(address(pool), type(uint256).max);
        odd.approve(address(book), type(uint256).max);
        yes.approve(address(pool), type(uint256).max);
        vm.stopPrank();
    }

    function test_opensAtTheSeededPrice() public view {
        assertEq(pool.price(ID), 0.7e18);
    }

    function test_buyingYesRaisesThePrice() public {
        vm.prank(juno);
        uint256 out = pool.buyYes(ID, 10 ether, 1);
        assertEq(yes.balanceOf(juno), out);
        assertEq(odd.balanceOf(juno), 90 ether);
        assertGt(pool.price(ID), 0.7e18);
    }

    function test_aNoBetSplitsAndSellsTheYes() public {
        vm.startPrank(juno);
        book.split(ID, 10 ether);
        uint256 got = pool.sellYes(ID, 10 ether, 1);
        vm.stopPrank();
        assertEq(no.balanceOf(juno), 10 ether);
        assertEq(odd.balanceOf(juno), 90 ether + got);
        assertLt(pool.price(ID), 0.7e18);
    }

    function test_respectsTheMinimumOut() public {
        vm.prank(juno);
        vm.expectRevert();
        pool.buyYes(ID, 10 ether, 100 ether);
    }

    function test_neverPricesAShareNearOrAboveOne() public {
        odd.mint(juno, 1_000 ether);
        vm.prank(juno);
        vm.expectRevert();
        pool.buyYes(ID, 500 ether, 1);
    }

    function test_onlyTheTownOpensOnceAndOnlyKnownMarkets() public {
        vm.prank(juno);
        vm.expectRevert(SharePool.NotTown.selector);
        pool.open(ID, 1 ether, 0.5 ether);
        vm.expectRevert(abi.encodeWithSelector(SharePool.PoolExists.selector, ID));
        pool.open(ID, 1 ether, 0.5 ether);
        bytes32 other = keccak256("x");
        vm.expectRevert(abi.encodeWithSelector(MarketBook.UnknownMarket.selector, other));
        pool.open(other, 1 ether, 0.5 ether);
    }

    function test_stopsTradingOnceSettledAndLetsTheTownWithdraw() public {
        vm.expectRevert(abi.encodeWithSelector(SharePool.NotSettled.selector, ID));
        pool.withdraw(ID);
        vm.prank(juno);
        pool.buyYes(ID, 10 ether, 1);
        book.settle(ID, MarketBook.Outcome.Yes, "1.1");
        vm.prank(juno);
        vm.expectRevert(abi.encodeWithSelector(SharePool.MarketClosed.selector, ID));
        pool.buyYes(ID, 1 ether, 0);
        uint256 held = yes.balanceOf(juno);
        book.redeem(ID, juno);
        assertEq(odd.balanceOf(juno), 90 ether + held);
        pool.withdraw(ID);
        book.redeem(ID, address(this));
        assertEq(yes.balanceOf(address(pool)), 0);
        assertEq(odd.balanceOf(address(pool)), 0);
    }
}
