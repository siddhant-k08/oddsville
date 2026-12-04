// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {ShareToken} from "./ShareToken.sol";

/// @title MarketBook
/// @notice Holds the collateral for every Oddsville market. 1 ODD splits into 1 YES and 1 NO share; the pair merges
/// back into 1 ODD while the market is open. Only the town settles a market, and it must cite the Hedera consensus
/// timestamp of the HCS message that decided it, so anyone can check the outcome against the town's public log.
/// After settlement each winning share redeems for 1 ODD; a called-off market pays 0.5 ODD per share of either side.
contract MarketBook {
    using SafeTransferLib for ERC20;

    enum Outcome {
        Open,
        Yes,
        No,
        Void
    }

    struct Market {
        ShareToken yes;
        ShareToken no;
        Outcome outcome;
    }

    error NotTown();
    error UnknownMarket(bytes32 marketId);
    error MarketExists(bytes32 marketId);
    error AlreadySettled(bytes32 marketId);
    error NotSettled(bytes32 marketId);
    error BadOutcome();

    event MarketCreated(bytes32 indexed marketId, string name, address yes, address no);
    event Split(bytes32 indexed marketId, address indexed account, uint256 amount);
    event Merged(bytes32 indexed marketId, address indexed account, uint256 amount);
    /// @param hederaRef Consensus timestamp of the HCS message with the result, e.g. "1796330000.000000001".
    event Settled(bytes32 indexed marketId, Outcome outcome, string hederaRef);
    event Redeemed(bytes32 indexed marketId, address indexed account, uint256 payout);

    ERC20 public immutable odd;
    address public immutable town;
    mapping(bytes32 => Market) public markets;
    /// @notice The market a share token belongs to; zero for any other token.
    mapping(address => bytes32) public marketOfShare;

    constructor(ERC20 _odd, address _town) {
        odd = _odd;
        town = _town;
    }

    modifier onlyTown() {
        if (msg.sender != town) revert NotTown();
        _;
    }

    function _market(bytes32 marketId) internal view returns (Market storage m) {
        m = markets[marketId];
        if (address(m.yes) == address(0)) revert UnknownMarket(marketId);
    }

    /// @notice Opens a market and its two share tokens. `name` is the town's market id, e.g. "m-12".
    function create(bytes32 marketId, string calldata name) external onlyTown returns (address yes, address no) {
        if (address(markets[marketId].yes) != address(0)) revert MarketExists(marketId);
        ShareToken y = new ShareToken(string.concat("Oddsville ", name, " YES"), "YES");
        ShareToken n = new ShareToken(string.concat("Oddsville ", name, " NO"), "NO");
        markets[marketId] = Market({yes: y, no: n, outcome: Outcome.Open});
        marketOfShare[address(y)] = marketId;
        marketOfShare[address(n)] = marketId;
        emit MarketCreated(marketId, name, address(y), address(n));
        return (address(y), address(n));
    }

    /// @notice Locks `amount` ODD and mints `amount` YES and `amount` NO to the caller.
    function split(bytes32 marketId, uint256 amount) external {
        Market storage m = _market(marketId);
        if (m.outcome != Outcome.Open) revert AlreadySettled(marketId);
        odd.safeTransferFrom(msg.sender, address(this), amount);
        m.yes.mint(msg.sender, amount);
        m.no.mint(msg.sender, amount);
        emit Split(marketId, msg.sender, amount);
    }

    /// @notice Burns `amount` of each side and returns `amount` ODD, while the market is open.
    function merge(bytes32 marketId, uint256 amount) external {
        Market storage m = _market(marketId);
        if (m.outcome != Outcome.Open) revert AlreadySettled(marketId);
        m.yes.burn(msg.sender, amount);
        m.no.burn(msg.sender, amount);
        odd.safeTransfer(msg.sender, amount);
        emit Merged(marketId, msg.sender, amount);
    }

    /// @notice The town's verdict, once. Void is for a market the town called off.
    function settle(bytes32 marketId, Outcome outcome, string calldata hederaRef) external onlyTown {
        Market storage m = _market(marketId);
        if (m.outcome != Outcome.Open) revert AlreadySettled(marketId);
        if (outcome == Outcome.Open) revert BadOutcome();
        m.outcome = outcome;
        emit Settled(marketId, outcome, hederaRef);
    }

    /// @notice What `account` would receive now for all its shares in a settled market.
    function payout(bytes32 marketId, address account) public view returns (uint256) {
        Market storage m = _market(marketId);
        uint256 y = m.yes.balanceOf(account);
        uint256 n = m.no.balanceOf(account);
        if (m.outcome == Outcome.Yes) return y;
        if (m.outcome == Outcome.No) return n;
        if (m.outcome == Outcome.Void) return (y + n) / 2;
        return 0;
    }

    /// @notice Burns all of `account`'s shares in a settled market and pays it in ODD. Anyone may call it for anyone,
    /// since the money only ever goes to the holder; the town uses this to pay out without the holder spending gas.
    function redeem(bytes32 marketId, address account) external returns (uint256 paid) {
        Market storage m = _market(marketId);
        if (m.outcome == Outcome.Open) revert NotSettled(marketId);
        paid = payout(marketId, account);
        uint256 y = m.yes.balanceOf(account);
        uint256 n = m.no.balanceOf(account);
        if (y > 0) m.yes.burn(account, y);
        if (n > 0) m.no.burn(account, n);
        if (paid > 0) odd.safeTransfer(account, paid);
        emit Redeemed(marketId, account, paid);
    }

    /// @notice False once the market behind a share token is settled; true for tokens that are not shares.
    /// The pool hook asks this before every swap, so a settled market stops trading on Uniswap at once.
    function tradable(address token) external view returns (bool) {
        bytes32 marketId = marketOfShare[token];
        return marketId == bytes32(0) || markets[marketId].outcome == Outcome.Open;
    }

    function outcomeOf(bytes32 marketId) external view returns (Outcome) {
        return _market(marketId).outcome;
    }
}
