// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {MarketBook} from "../src/MarketBook.sol";
import {ShareToken} from "../src/ShareToken.sol";
import {TownToken} from "../src/TownToken.sol";

contract MarketBookTest is Test {
    TownToken odd;
    MarketBook book;
    bytes32 constant ID = keccak256("m-1");
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    ShareToken yes;
    ShareToken no;

    function setUp() public {
        odd = new TownToken("Oddsville Dollar", "ODD", address(this));
        book = new MarketBook(ERC20(address(odd)), address(this));
        (address y, address n) = book.create(ID, "m-1");
        yes = ShareToken(y);
        no = ShareToken(n);
        for (uint256 i; i < 2; i++) {
            address who = i == 0 ? alice : bob;
            odd.mint(who, 100 ether);
            vm.prank(who);
            odd.approve(address(book), type(uint256).max);
        }
    }

    function _split(address who, uint256 amount) internal {
        vm.prank(who);
        book.split(ID, amount);
    }

    function test_createsNamedShareTokens() public view {
        assertEq(yes.name(), "Oddsville m-1 YES");
        assertEq(no.symbol(), "NO");
        assertEq(yes.book(), address(book));
    }

    function test_onlyTheTownCreatesAndSettles() public {
        vm.startPrank(alice);
        vm.expectRevert(MarketBook.NotTown.selector);
        book.create(keccak256("m-2"), "m-2");
        vm.expectRevert(MarketBook.NotTown.selector);
        book.settle(ID, MarketBook.Outcome.Yes, "1.1");
        vm.stopPrank();
    }

    function test_refusesADuplicateOrUnknownMarket() public {
        vm.expectRevert(abi.encodeWithSelector(MarketBook.MarketExists.selector, ID));
        book.create(ID, "m-1");
        bytes32 other = keccak256("nope");
        vm.expectRevert(abi.encodeWithSelector(MarketBook.UnknownMarket.selector, other));
        book.split(other, 1);
    }

    function test_splitLocksOddAndMintsBothSides() public {
        vm.expectEmit(true, true, false, true, address(book));
        emit MarketBook.Split(ID, alice, 10 ether);
        _split(alice, 10 ether);
        assertEq(odd.balanceOf(alice), 90 ether);
        assertEq(odd.balanceOf(address(book)), 10 ether);
        assertEq(yes.balanceOf(alice), 10 ether);
        assertEq(no.balanceOf(alice), 10 ether);
    }

    function test_mergeReturnsOddWhileOpen() public {
        _split(alice, 10 ether);
        vm.prank(alice);
        book.merge(ID, 4 ether);
        assertEq(odd.balanceOf(alice), 94 ether);
        assertEq(yes.balanceOf(alice), 6 ether);
        assertEq(no.balanceOf(alice), 6 ether);
    }

    function test_mergeNeedsBothSides() public {
        _split(alice, 10 ether);
        vm.prank(alice);
        no.transfer(bob, 10 ether);
        vm.prank(alice);
        vm.expectRevert();
        book.merge(ID, 1 ether);
    }

    function test_settlesOnceWithTheHederaReference() public {
        vm.expectEmit(true, false, false, true, address(book));
        emit MarketBook.Settled(ID, MarketBook.Outcome.No, "1796330000.000000001");
        book.settle(ID, MarketBook.Outcome.No, "1796330000.000000001");
        assertEq(uint8(book.outcomeOf(ID)), uint8(MarketBook.Outcome.No));
        vm.expectRevert(abi.encodeWithSelector(MarketBook.AlreadySettled.selector, ID));
        book.settle(ID, MarketBook.Outcome.Yes, "x");
    }

    function test_cannotSettleToOpen() public {
        vm.expectRevert(MarketBook.BadOutcome.selector);
        book.settle(ID, MarketBook.Outcome.Open, "x");
    }

    function test_noSplitOrMergeAfterSettlement() public {
        _split(alice, 2 ether);
        book.settle(ID, MarketBook.Outcome.Yes, "x");
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(MarketBook.AlreadySettled.selector, ID));
        book.split(ID, 1 ether);
        vm.expectRevert(abi.encodeWithSelector(MarketBook.AlreadySettled.selector, ID));
        book.merge(ID, 1 ether);
        vm.stopPrank();
    }

    function test_noRedeemBeforeSettlement() public {
        _split(alice, 1 ether);
        vm.expectRevert(abi.encodeWithSelector(MarketBook.NotSettled.selector, ID));
        book.redeem(ID, alice);
    }

    function test_yesWinnersGetOneOddPerShare() public {
        _split(alice, 10 ether);
        vm.prank(alice);
        no.transfer(bob, 10 ether); // alice holds YES only, bob holds NO only
        book.settle(ID, MarketBook.Outcome.Yes, "x");
        assertEq(book.payout(ID, alice), 10 ether);
        assertEq(book.payout(ID, bob), 0);
        book.redeem(ID, alice);
        book.redeem(ID, bob);
        assertEq(odd.balanceOf(alice), 100 ether);
        assertEq(odd.balanceOf(bob), 100 ether);
        assertEq(yes.balanceOf(alice), 0);
        assertEq(no.balanceOf(bob), 0);
        assertEq(odd.balanceOf(address(book)), 0);
    }

    function test_noWinnersGetOneOddPerShare() public {
        _split(alice, 6 ether);
        vm.prank(alice);
        yes.transfer(bob, 6 ether);
        book.settle(ID, MarketBook.Outcome.No, "x");
        book.redeem(ID, alice);
        book.redeem(ID, bob);
        assertEq(odd.balanceOf(alice), 100 ether);
        assertEq(odd.balanceOf(bob), 100 ether);
    }

    function test_voidPaysHalfPerShareOfEitherSide() public {
        _split(alice, 10 ether);
        vm.prank(alice);
        no.transfer(bob, 10 ether);
        book.settle(ID, MarketBook.Outcome.Void, "x");
        book.redeem(ID, alice);
        book.redeem(ID, bob);
        assertEq(odd.balanceOf(alice), 95 ether);
        assertEq(odd.balanceOf(bob), 105 ether);
    }

    function test_anyoneRedeemsButOnlyTheHolderIsPaid() public {
        _split(alice, 3 ether);
        book.settle(ID, MarketBook.Outcome.Yes, "x");
        vm.prank(bob);
        uint256 paid = book.redeem(ID, alice);
        assertEq(paid, 3 ether);
        assertEq(odd.balanceOf(alice), 100 ether);
        assertEq(odd.balanceOf(bob), 100 ether);
    }

    function test_redeemingTwicePaysNothingMore() public {
        _split(alice, 3 ether);
        book.settle(ID, MarketBook.Outcome.Yes, "x");
        book.redeem(ID, alice);
        assertEq(book.redeem(ID, alice), 0);
        assertEq(odd.balanceOf(alice), 97 ether + 3 ether);
    }

    function test_onlyTheBookMintsOrBurnsShares() public {
        vm.expectRevert(ShareToken.NotBook.selector);
        yes.mint(alice, 1);
        vm.expectRevert(ShareToken.NotBook.selector);
        no.burn(alice, 1);
    }

    /// The book can always pay every holder, whatever the outcome and however shares moved.
    function testFuzz_alwaysSolvent(uint96 a, uint96 b, uint96 moved, uint8 result) public {
        uint256 amountA = bound(a, 0, 100 ether);
        uint256 amountB = bound(b, 0, 100 ether);
        _split(alice, amountA);
        _split(bob, amountB);
        uint256 give = bound(moved, 0, amountA);
        vm.prank(alice);
        yes.transfer(bob, give);
        MarketBook.Outcome outcome = MarketBook.Outcome(bound(result, 1, 3));
        book.settle(ID, outcome, "x");
        book.redeem(ID, alice);
        book.redeem(ID, bob);
        assertEq(yes.totalSupply(), 0);
        assertEq(no.totalSupply(), 0);
        assertLe(odd.balanceOf(address(book)), 1);
        assertGe(odd.balanceOf(alice) + odd.balanceOf(bob) + odd.balanceOf(address(book)), 200 ether);
    }
}
