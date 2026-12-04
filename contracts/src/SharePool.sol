// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {MarketBook} from "./MarketBook.sol";
import {ShareToken} from "./ShareToken.sol";

/// @title SharePool
/// @notice The town's markets on Hedera, where Uniswap v4 is not deployed: one constant product pool of YES shares
/// against ODD per market in the MarketBook. The YES price is ODD reserve over YES reserve. A NO bet is a split in the
/// book followed by selling the YES here. Swaps stop the moment the book settles the market. Testnet only.
contract SharePool {
    using SafeTransferLib for ERC20;

    uint256 private constant ONE = 1e18;
    /// @dev A swap may not push the price outside this range: a share is never worth more than 1 ODD.
    uint256 public constant MIN_PRICE = 0.01e18;
    uint256 public constant MAX_PRICE = 0.99e18;
    uint256 private constant FEE_BPS = 30;

    struct Pool {
        ERC20 yes;
        uint256 yesReserve;
        uint256 oddReserve;
    }

    error NotTown();
    error NoPool(bytes32 marketId);
    error PoolExists(bytes32 marketId);
    error MarketClosed(bytes32 marketId);
    error TooLittleOut(uint256 out);
    error PriceOutOfRange(uint256 price);
    error NotSettled(bytes32 marketId);

    event Opened(bytes32 indexed marketId, uint256 yesAmount, uint256 oddAmount);
    event Swapped(bytes32 indexed marketId, address indexed account, bool boughtYes, uint256 amountIn, uint256 amountOut, uint256 priceAfter);

    ERC20 public immutable odd;
    MarketBook public immutable book;
    address public immutable town;
    mapping(bytes32 => Pool) public pools;

    constructor(ERC20 _odd, MarketBook _book, address _town) {
        odd = _odd;
        book = _book;
        town = _town;
    }

    modifier onlyTown() {
        if (msg.sender != town) revert NotTown();
        _;
    }

    function _open(bytes32 marketId) internal view returns (Pool storage p) {
        p = pools[marketId];
        if (address(p.yes) == address(0)) revert NoPool(marketId);
        if (!book.tradable(address(p.yes))) revert MarketClosed(marketId);
    }

    /// @notice Seeds a market's pool with the town's YES shares and ODD, which sets the opening price.
    function open(bytes32 marketId, uint256 yesAmount, uint256 oddAmount) external onlyTown {
        if (address(pools[marketId].yes) != address(0)) revert PoolExists(marketId);
        book.outcomeOf(marketId); // reverts for a market the book does not know
        (ShareToken yes,,) = book.markets(marketId);
        if (!book.tradable(address(yes))) revert MarketClosed(marketId);
        uint256 opening = oddAmount * ONE / yesAmount;
        if (opening < MIN_PRICE || opening > MAX_PRICE) revert PriceOutOfRange(opening);
        pools[marketId] = Pool({yes: ERC20(address(yes)), yesReserve: yesAmount, oddReserve: oddAmount});
        ERC20(address(yes)).safeTransferFrom(msg.sender, address(this), yesAmount);
        odd.safeTransferFrom(msg.sender, address(this), oddAmount);
        emit Opened(marketId, yesAmount, oddAmount);
    }

    function price(bytes32 marketId) public view returns (uint256) {
        Pool storage p = pools[marketId];
        if (address(p.yes) == address(0)) revert NoPool(marketId);
        return p.oddReserve * ONE / p.yesReserve;
    }

    function _out(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) internal pure returns (uint256) {
        uint256 net = amountIn * (10_000 - FEE_BPS);
        return net * reserveOut / (reserveIn * 10_000 + net);
    }

    function buyYes(bytes32 marketId, uint256 oddIn, uint256 minOut) external returns (uint256 out) {
        Pool storage p = _open(marketId);
        out = _out(oddIn, p.oddReserve, p.yesReserve);
        if (out < minOut) revert TooLittleOut(out);
        p.oddReserve += oddIn;
        p.yesReserve -= out;
        uint256 after_ = _checked(p);
        odd.safeTransferFrom(msg.sender, address(this), oddIn);
        p.yes.safeTransfer(msg.sender, out);
        emit Swapped(marketId, msg.sender, true, oddIn, out, after_);
    }

    function sellYes(bytes32 marketId, uint256 yesIn, uint256 minOut) external returns (uint256 out) {
        Pool storage p = _open(marketId);
        out = _out(yesIn, p.yesReserve, p.oddReserve);
        if (out < minOut) revert TooLittleOut(out);
        p.yesReserve += yesIn;
        p.oddReserve -= out;
        uint256 after_ = _checked(p);
        p.yes.safeTransferFrom(msg.sender, address(this), yesIn);
        odd.safeTransfer(msg.sender, out);
        emit Swapped(marketId, msg.sender, false, yesIn, out, after_);
    }

    /// @notice After settlement the town takes the pool's reserves back, to redeem its shares.
    function withdraw(bytes32 marketId) external onlyTown {
        Pool storage p = pools[marketId];
        if (address(p.yes) == address(0)) revert NoPool(marketId);
        if (book.tradable(address(p.yes))) revert NotSettled(marketId);
        uint256 y = p.yesReserve;
        uint256 o = p.oddReserve;
        p.yesReserve = 0;
        p.oddReserve = 0;
        p.yes.safeTransfer(town, y);
        odd.safeTransfer(town, o);
    }

    function _checked(Pool storage p) internal view returns (uint256 now_) {
        now_ = p.oddReserve * ONE / p.yesReserve;
        if (now_ < MIN_PRICE || now_ > MAX_PRICE) revert PriceOutOfRange(now_);
    }
}
