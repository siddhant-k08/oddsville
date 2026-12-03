// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";

/// @title TownToken
/// @notice A test token the town mints: the town dollar (ODD) that trades are priced in, and one YES share token
/// per market, worth 1 ODD if the market resolves YES. Testnet only; it has no value.
contract TownToken is ERC20 {
    error NotTown();

    address public immutable town;

    constructor(string memory name, string memory symbol, address _town) ERC20(name, symbol, 18) {
        town = _town;
    }

    function mint(address to, uint256 amount) external {
        if (msg.sender != town) revert NotTown();
        _mint(to, amount);
    }
}
