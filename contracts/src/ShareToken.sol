// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";

/// @title ShareToken
/// @notice One side (YES or NO) of one Oddsville market. Only the market book mints and burns it, so every share in
/// existence is backed by 1 ODD held by the book until the market settles. Testnet only; it has no value.
contract ShareToken is ERC20 {
    error NotBook();

    address public immutable book;

    constructor(string memory name, string memory symbol) ERC20(name, symbol, 18) {
        book = msg.sender;
    }

    function mint(address to, uint256 amount) external {
        if (msg.sender != book) revert NotBook();
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external {
        if (msg.sender != book) revert NotBook();
        _burn(from, amount);
    }
}
