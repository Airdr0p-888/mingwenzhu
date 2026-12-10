// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {QuicknetVerifier} from "./QuicknetVerifier.sol";

import {ERC20Upgradeable} from "@openzeppelin/contracts-upgradeable/token/ERC20/ERC20Upgradeable.sol";
import {ReentrancyGuardUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/ReentrancyGuardUpgradeable.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

contract QBBAProxy is ERC1967Proxy {
    constructor(address implementation, bytes memory data) ERC1967Proxy(implementation,data) {}
}

interface IV2Factory { function createPair(address,address) external returns(address); }
interface IV2Pair { function getReserves() external view returns(uint112,uint112,uint32); }
interface IV2Router {
    function factory() external view returns(address);
    function WETH() external view returns(address);
    function addLiquidityETH(address,uint256,uint256,uint256,address,uint256) external payable returns(uint256,uint256,uint256);
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[] calldata,address,uint256) external payable;
    function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[] calldata,address,uint256) external;
}
interface ITaxReceiver { function receiveTax(uint256 minBuybackTokens) external payable; }

/// @notice Economic prototype with drand quicknet randomness. Not an audited or post-quantum system.
contract QBBAToken is ERC20Upgradeable, ReentrancyGuardUpgradeable {
    address public vault;
    IV2Router public router;
    address public pair;
    uint16 public constant buyTaxBps = 200;
    uint16 public constant sellTaxBps = 200;
    bool public tradingOpen;
    bool private swapping;
    event TaxProcessed(uint256 tokens, uint256 bnb);

    constructor() { _disableInitializers(); }
    function initialize(address v, address r, uint256 supply) external initializer {
        require(block.chainid == 56 || block.chainid == 97 || block.chainid == 31337, "Unsupported chain");
        __ERC20_init("QBBA", "QBBA");
        __ReentrancyGuard_init();
        vault = v;
        router = IV2Router(r);
        pair = IV2Factory(router.factory()).createPair(address(this), router.WETH());
        _mint(v, supply);
    }
    receive() external payable { require(msg.sender == address(router), "Router only"); }
    function openTrading() external { require(msg.sender == vault, "Vault only"); tradingOpen = true; }
    function burn(uint256 amount) external { _burn(msg.sender, amount); }
    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && from != vault && to != vault) {
            require(tradingOpen, "Not graduated");
            if (!swapping && (from == pair || to == pair)) {
                uint256 tax = value * (from == pair ? buyTaxBps : sellTaxBps) / 10_000;
                super._update(from, address(this), tax);
                value -= tax;
            }
        }
        super._update(from, to, value);
    }
    /// @dev Fees remain QBBA until a holder calls this, with a nonzero minimum output.
    ///      Caller-selected slippage is a testnet limitation; this is not an audited MEV design.
    function processTax(uint256 amount, uint256 minBnbOut, uint256 minBuybackTokens) external nonReentrant {
        require(tradingOpen && amount > 0 && amount <= balanceOf(address(this)) && minBnbOut > 0 && minBuybackTokens > 0, "Invalid fee swap");
        address[] memory path = new address[](2);
        path[0] = address(this); path[1] = router.WETH();
        _approve(address(this), address(router), amount);
        swapping = true;
        uint256 beforeBalance = address(this).balance;
        router.swapExactTokensForETHSupportingFeeOnTransferTokens(amount, minBnbOut, path, address(this), block.timestamp);
        swapping = false;
        _approve(address(this), address(router), 0);
        uint256 received = address(this).balance - beforeBalance;
        ITaxReceiver(vault).receiveTax{value:received}(minBuybackTokens);
        emit TaxProcessed(amount, received);
    }
}

contract QBBAVault is ReentrancyGuardUpgradeable {
    using SafeERC20 for IERC20;
    uint256 public constant MINT_PRICE = 0.001 ether;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 private constant SCALE = 1e24;
    address public deployer;
    IV2Router public router;
    QBBAToken public token;
    uint256 public maxItems;
    uint256 public mintDeadline;
    uint256 public bridgeReserve;
    bool public poolOpened;
    uint256 public mintedTotal;
    uint256 public heldActive;
    uint256 public pooledAvailable;
    uint256 public escrowBnb;
    uint256 public mintWalletPaidBnb;
    event MintProceedsAllocated(uint256 liquidityBnb, uint256 walletBnb);
    uint256 public totalWeight;
    uint256 public totalBurned;
    uint256 public dividendsReceived;
    uint256 public dividendsPaid;
    // Fixed, immutable recipient; no administrator or upgrade entry points.
    address public constant TAX_WALLET = address(bytes20(hex"12d2c3a6e29502aa16bf9dd8d62b86dfc1dac3e8"));
    uint256 public taxesReceived;
    uint256 public pendingDividendBnb;
    uint256 public buybackPendingBnb;
    uint256 public buybackSpentBnb;
    uint256 public buybackTokensBurned;
    uint256 public walletPendingBnb;
    uint256 public walletPaidBnb;
    uint256 public accDividendPerWeight;
    uint256 public quotaBlock;
    uint8 public mintedInBlock;
    uint256[4] public remainingByTier;
    mapping(uint256 => uint256) private drawSlots;
    mapping(address => uint256) public lastMintBlock;
    mapping(uint256 => uint8) public itemState; // 0 available, 1 held, 2 vault, 3 refunded
    mapping(uint256 => address) public ownerOf;
    mapping(address => uint256) public weightOf;
    mapping(address => uint256) private dividendDebt;
    mapping(address => uint256) private credit;
    mapping(address => uint256[]) private owned;
    mapping(uint256 => uint256) private ownedIndex;
    // Append-only storage for the drand release. Existing completed collections cannot migrate.
    QuicknetVerifier public randomnessVerifier;
    uint256 public requestsTotal;
    uint256 public nextRequest;
    uint256 public pendingRequests;
    uint256 public settlementDeadline;
    uint256 public constant DRAND_GENESIS = 1692803367;
    uint256 public constant DRAND_PERIOD = 3;
    uint256 public constant RANDOMNESS_LOOKAHEAD = 15;
    struct MintRequest { address owner; uint64 round; uint8 status; uint256 item; }
    mapping(uint256 => MintRequest) public mintRequests; // 1 waiting, 2 card issued, 3 refunded
    mapping(uint64 => bytes32) public beaconRandomness;
    mapping(uint64 => bool) public beaconReceived;
    mapping(uint64 => uint256) public roundRequestCount;
    mapping(address => uint256[]) private userRequests;
    uint256 public constant DELIVERY_FEE = 0;
    uint256 public deliveryReserve;
    mapping(address => uint256) public deliveryCredit;
    event DeliveryEarned(address indexed relay, uint256 amount);
    event DeliveryClaimed(address indexed relay, uint256 amount);
    event MintRequested(address indexed user, uint256 indexed requestId, uint64 indexed round);
    event BeaconAccepted(uint64 indexed round, bytes32 randomness);
    event RequestSettled(uint256 indexed requestId, uint256 indexed item, address indexed owner);
    event PendingRefunded(address indexed owner, uint256 amount);

    event Minted(address indexed user, uint256 indexed id, uint8 tier);
    event Graduated(address pair, uint256 tokenAmount, uint256 bnbAmount, uint256 lpBurned);
    event GraduationDeferred(bytes reason);
    event Unwrapped(address indexed user, uint256 indexed id, uint256 amount);
    event Wrapped(address indexed user, uint256 indexed id, uint256 burned);
    event Refunded(address indexed user, uint256 amount);
    event DividendClaimed(address indexed user, uint256 amount);
    event TaxAllocated(uint256 received, uint256 dividends, uint256 buyback, uint256 wallet);
    event BuybackBurned(uint256 bnbSpent, uint256 tokensBurned);
    event BuybackDeferred(uint256 bnbAmount, bytes reason);
    event WalletPaid(address indexed recipient, uint256 amount);
    event WalletPaymentDeferred(uint256 amount);

    constructor() { _disableInitializers(); }
    function initialize(address creator, address r, bool quick, address tokenAddress, address verifierAddress) external initializer {
        __ReentrancyGuard_init();
        require(block.chainid == 56 || block.chainid == 97 || block.chainid == 31337, "Unsupported chain");
        require(r.code.length > 0, "Router missing");
        deployer = creator;
        router = IV2Router(r);
        maxItems = quick ? 5 : 10_000;
        mintDeadline = block.timestamp + (quick ? 10 minutes : 7 days);
        remainingByTier = quick ? [uint256(2), uint256(1), uint256(1), uint256(1)] : [maxItems / 2, maxItems * 15 / 100, maxItems / 4, maxItems / 10];
        bridgeReserve = quick ? 265_000 ether : maxItems * 50_000 ether;
        token = QBBAToken(payable(tokenAddress));
        _enableDrand(verifierAddress);
    }
    receive() external payable { require(msg.sender == address(router), "Router only"); }
    /// @notice Deployment start derived from the original fixed-duration profiles; no storage migration.
    function deploymentStartedAt() public view returns(uint256) {
        require(maxItems == 5 || maxItems == 10_000, "Invalid profile");
        return mintDeadline - (maxItems == 5 ? 10 minutes : 7 days);
    }
    function _enableDrand(address verifierAddress) private {
        require(address(randomnessVerifier) == address(0) && verifierAddress.code.length > 0, "Verifier already set/invalid");
        require(QuicknetVerifier(verifierAddress).CHAIN_HASH() == 0x52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971, "Wrong beacon");
        randomnessVerifier = QuicknetVerifier(verifierAddress);
        nextRequest = 1;
        settlementDeadline = mintDeadline + (maxItems == 5 ? 1 hours : 1 days);
    }
    function requestIds(address user) external view returns(uint256[] memory) { return userRequests[user]; }
    function scheduledRound(uint256 timestamp) public pure returns(uint64) {
        require(timestamp >= DRAND_GENESIS, "Before beacon genesis");
        return uint64((timestamp + RANDOMNESS_LOOKAHEAD - DRAND_GENESIS) / DRAND_PERIOD + 2);
    }
    function roundTimestamp(uint64 round) public pure returns(uint256) { require(round > 0, "Invalid round"); return DRAND_GENESIS + (uint256(round)-1)*DRAND_PERIOD; }
    function tierOf(uint256 id) public view returns(uint8) {
        require(id < maxItems, "Invalid item");
        if (maxItems == 5) return id == 0 ? 3 : id == 1 ? 2 : id == 2 ? 1 : 0;
        uint256 x = id % 20;
        return x < 2 ? 3 : x < 7 ? 2 : x < 10 ? 1 : 0;
    }
    function itemPar(uint256 id) public view returns(uint256 par, uint256 weight) {
        uint8 t = tierOf(id);
        if (t == 3) return (75_000 ether, 30);
        if (t == 2) return (60_000 ether, 18);
        if (t == 1) return (50_000 ether, 12);
        return (40_000 ether, 10);
    }
    function quota() external view returns(uint256 blk,uint8 count,uint256 apex,uint256 rare,uint256 uncommon) {
        return (block.number,quotaBlock == block.number ? mintedInBlock : 0,remainingByTier[3],remainingByTier[2],remainingByTier[1]);
    }
    function ownedItems(address user) external view returns(uint256[] memory) { return owned[user]; }
    function items(uint256 start, uint256 count) external view returns(uint8[] memory states, address[] memory owners) {
        require(start < maxItems && count <= 100, "Invalid range");
        if(start+count > maxItems) count = maxItems-start;
        states = new uint8[](count); owners = new address[](count);
        for(uint256 i; i<count; i++) { states[i]=itemState[start+i]; owners[i]=ownerOf[start+i]; }
    }
    function _addOwned(address user,uint256 id) private { ownedIndex[id]=owned[user].length; owned[user].push(id); }
    function _removeOwned(address user,uint256 id) private {
        uint256 index=ownedIndex[id]; uint256 last=owned[user][owned[user].length-1];
        owned[user][index]=last; ownedIndex[last]=index; owned[user].pop(); delete ownedIndex[id];
    }
    /// @notice Locks payer, sequence and a FUTURE quicknet round. No re-roll or per-request cancellation.
    function mintRandom() external payable nonReentrant {
        require(address(randomnessVerifier) != address(0), "Drand not configured");
        require(block.timestamp < mintDeadline && !poolOpened, "Mint closed");
        require(msg.value == MINT_PRICE, "Exact mint price");
        require(requestsTotal < maxItems, "Sold out");
        require(lastMintBlock[msg.sender] != block.number, "One per wallet/block");
        if (quotaBlock != block.number) { quotaBlock = block.number; mintedInBlock = 0; }
        require(mintedInBlock < 10, "Block full");
        mintedInBlock++; lastMintBlock[msg.sender] = block.number;
        uint256 requestId = ++requestsTotal;
        uint64 round = scheduledRound(block.timestamp);
        mintRequests[requestId] = MintRequest(msg.sender,round,1,0);
        userRequests[msg.sender].push(requestId);
        roundRequestCount[round]++;
        pendingRequests++; escrowBnb += MINT_PRICE;
        
        emit MintRequested(msg.sender,requestId,round);
        if (requestsTotal == maxItems) _graduate();
    }
    /// @notice Owner submits the fixed-round proof and pays only network gas.
    /// Inventory is assigned in opening order; public proofs permit preview and timing choices.
    function openPack(uint256 requestId, bytes calldata signature) external nonReentrant {
        require(poolOpened || block.timestamp < settlementDeadline, "Settlement closed");
        MintRequest storage request = mintRequests[requestId];
        require(request.owner == msg.sender && request.status == 1, "Not your sealed pack");
        require(block.timestamp >= roundTimestamp(request.round), "Future round");
        if (!beaconReceived[request.round]) {
            bytes32 randomness = randomnessVerifier.verify(request.round,signature);
            beaconRandomness[request.round] = randomness; beaconReceived[request.round] = true;
            emit BeaconAccepted(request.round,randomness);
        }
            uint256 remaining = maxItems - mintedTotal;
            uint256 random = uint256(keccak256(abi.encode(beaconRandomness[request.round],block.chainid,address(this),requestId)));
            uint256 limit = type(uint256).max - type(uint256).max % remaining;
            while(random >= limit) random = uint256(keccak256(abi.encode(random)));
            uint256 position = random % remaining;
            uint256 id = drawSlots[position] == 0 ? position : drawSlots[position]-1;
            uint256 last = remaining-1;
            drawSlots[position] = drawSlots[last] == 0 ? last+1 : drawSlots[last];
            delete drawSlots[last];
            uint8 t = tierOf(id); remainingByTier[t]--;
            itemState[id] = 1; ownerOf[id] = request.owner; _addOwned(request.owner,id);
            request.status = 2; request.item = id;
            mintedTotal++; heldActive++; pendingRequests--;
            (,uint256 weight) = itemPar(id); _changeWeight(request.owner,weight,true);
            emit Minted(request.owner,id,t);
            emit RequestSettled(requestId,id,request.owner);

    }
    /// @notice Whole round ends at a fixed deadline; pending requests cannot individually re-roll.
    function refundPending(uint256[] calldata requestIds_) external nonReentrant {
        require(refundActive() && requestIds_.length > 0 && requestIds_.length <= 100, "Refund unavailable");
        for(uint256 i; i < requestIds_.length; i++) {
            MintRequest storage request = mintRequests[requestIds_[i]];
            require(request.owner == msg.sender && request.status == 1, "Not your pending request");
            request.status = 3; pendingRequests--;
        }
        uint256 principal = requestIds_.length*MINT_PRICE; escrowBnb -= principal;
        uint256 amount = principal;
        (bool ok,) = msg.sender.call{value:amount}(""); require(ok,"Refund send failed");
        emit PendingRefunded(msg.sender,amount);
    }
    function graduateFromMint() external { require(msg.sender == address(this), "Self only"); _graduate(); }
    function graduate() external nonReentrant { _graduate(); }
    function _graduate() private {
        require(!poolOpened && requestsTotal == maxItems && block.timestamp < settlementDeadline, "Cannot graduate");
        (uint112 r0,uint112 r1,) = IV2Pair(token.pair()).getReserves();
        require(r0 == 0 && r1 == 0, "Pair not empty");
        uint256 principal = escrowBnb;
        uint256 bnb = principal * 80 / 100;
        uint256 walletShare = principal - bnb;
        poolOpened = true; escrowBnb = 0;
        token.approve(address(router), bridgeReserve);
        (uint256 usedTokens,uint256 usedBnb,uint256 lp) = router.addLiquidityETH{value:bnb}(
            address(token),bridgeReserve,bridgeReserve,bnb,DEAD,block.timestamp
        );
        require(usedTokens == bridgeReserve && usedBnb == bnb && lp > 0, "Liquidity mismatch");
        token.approve(address(router),0);
        token.openTrading();
        mintWalletPaidBnb += walletShare;
        (bool paid,) = TAX_WALLET.call{value:walletShare,gas:50_000}("");
        require(paid, "Mint wallet transfer failed");
        emit MintProceedsAllocated(bnb,walletShare);
        emit Graduated(token.pair(),usedTokens,usedBnb,lp);
    }
    function unwrap(uint256 id) external nonReentrant {
        require(poolOpened && itemState[id] == 1 && ownerOf[id] == msg.sender, "Not held/open");
        (uint256 par,uint256 weight) = itemPar(id);
        _changeWeight(msg.sender, weight, false);
        itemState[id] = 2; ownerOf[id] = address(0); heldActive--; pooledAvailable++;
        _removeOwned(msg.sender,id);
        require(token.transfer(msg.sender,par), "Transfer failed");
        emit Unwrapped(msg.sender,id,par);
    }
    function wrap(uint256 id) external nonReentrant {
        require(poolOpened && itemState[id] == 2, "Not pooled/open");
        (uint256 par,uint256 weight) = itemPar(id);
        uint256 burned = par / 50;
        require(token.transferFrom(msg.sender,address(this),par+burned), "Transfer failed");
        token.burn(burned); totalBurned += burned;
        itemState[id] = 1; ownerOf[id] = msg.sender; heldActive++; pooledAvailable--;
        _addOwned(msg.sender,id);
        _changeWeight(msg.sender, weight, true);
        emit Wrapped(msg.sender,id,burned);
    }
    function refundActive() public view returns(bool) { return !poolOpened && block.timestamp >= settlementDeadline && settlementDeadline != 0; }
    /// @notice Each owner claims in batches of up to 100, paying their own transaction gas.
    function refund(uint256[] calldata ids) external nonReentrant {
        require(refundActive() && ids.length > 0 && ids.length <= 100, "Refund unavailable");
        for(uint256 i; i < ids.length; i++) {
            uint256 id = ids[i];
            require(itemState[id] == 1 && ownerOf[id] == msg.sender, "Not your held item");
            (,uint256 weight) = itemPar(id);
            _changeWeight(msg.sender,weight,false);
            itemState[id] = 3; ownerOf[id] = address(0); heldActive--;
            _removeOwned(msg.sender,id);
        }
        uint256 amount = ids.length * MINT_PRICE;
        escrowBnb -= amount;
        (bool ok,) = msg.sender.call{value:amount}(""); require(ok,"Refund send failed");
        emit Refunded(msg.sender,amount);
    }
    function _settle(address user) private {
        credit[user] += weightOf[user] * accDividendPerWeight / SCALE - dividendDebt[user];
    }
    function _changeWeight(address user, uint256 weight, bool add) private {
        _settle(user);
        if (add) { weightOf[user] += weight; totalWeight += weight; }
        else { weightOf[user] -= weight; totalWeight -= weight; }
        dividendDebt[user] = weightOf[user] * accDividendPerWeight / SCALE;
        if (add) _distributeQueuedDividends();
    }
    /// @notice All swapped tax enters this vault, then receives its 30 / 20 / 50 allocation.
    /// Failed external actions retain only their own allocated balances for retry.
    function receiveTax(uint256 minBuybackTokens) external payable nonReentrant {
        require(msg.sender == address(token) && poolOpened, "Token only");
        uint256 dividendShare = msg.value * 30 / 100;
        uint256 buybackShare = msg.value * 20 / 100;
        uint256 walletShare = msg.value - dividendShare - buybackShare;
        taxesReceived += msg.value;
        dividendsReceived += dividendShare;
        pendingDividendBnb += dividendShare;
        buybackPendingBnb += buybackShare;
        walletPendingBnb += walletShare;
        _distributeQueuedDividends();
        emit TaxAllocated(msg.value, dividendShare, buybackShare, walletShare);
        _payTaxWallet();
        if (buybackShare > 0) {
            try this.buybackFromTax{gas:500_000}(buybackShare,minBuybackTokens) {}
            catch(bytes memory reason) { emit BuybackDeferred(buybackShare,reason); }
        }
    }
    function _distributeQueuedDividends() private {
        if (totalWeight == 0 || pendingDividendBnb == 0) return;
        accDividendPerWeight += pendingDividendBnb * SCALE / totalWeight;
        pendingDividendBnb = 0;
    }
    /// @dev Only the locked receiveTax path can call this helper.
    function buybackFromTax(uint256 amount, uint256 minTokensOut) external {
        require(msg.sender == address(this), "Self only");
        _buyback(amount,minTokensOut);
    }
    /// @notice Anyone may retry pending buyback funds; the destination cannot be changed.
    function processBuyback(uint256 amount, uint256 minTokensOut) external nonReentrant {
        _buyback(amount,minTokensOut);
    }
    function _buyback(uint256 amount, uint256 minTokensOut) private {
        require(poolOpened && amount > 0 && amount <= buybackPendingBnb && minTokensOut > 0, "Invalid buyback");
        buybackPendingBnb -= amount;
        address[] memory path = new address[](2);
        path[0] = router.WETH(); path[1] = address(token);
        uint256 beforeBalance = token.balanceOf(address(this));
        router.swapExactETHForTokensSupportingFeeOnTransferTokens{value:amount}(minTokensOut,path,address(this),block.timestamp);
        uint256 bought = token.balanceOf(address(this)) - beforeBalance;
        require(bought >= minTokensOut, "Insufficient buyback output");
        // Burn only the received delta; the inscription backing remains untouched.
        token.burn(bought);
        buybackSpentBnb += amount;
        buybackTokensBurned += bought;
        emit BuybackBurned(amount,bought);
    }
    function flushTaxWallet() external nonReentrant {
        require(walletPendingBnb > 0, "No wallet payment");
        _payTaxWallet();
    }
    function _payTaxWallet() private {
        uint256 amount = walletPendingBnb;
        if (amount == 0) return;
        walletPendingBnb = 0;
        (bool ok,) = TAX_WALLET.call{value:amount,gas:50_000}("");
        if (ok) { walletPaidBnb += amount; emit WalletPaid(TAX_WALLET,amount); }
        else { walletPendingBnb = amount; emit WalletPaymentDeferred(amount); }
    }
    function pendingDividend(address user) public view returns(uint256) {
        return credit[user] + weightOf[user] * accDividendPerWeight / SCALE - dividendDebt[user];
    }
    function claimDividend() external nonReentrant {
        _settle(msg.sender);
        dividendDebt[msg.sender] = weightOf[msg.sender] * accDividendPerWeight / SCALE;
        uint256 amount = credit[msg.sender]; require(amount > 0,"No dividends");
        credit[msg.sender] = 0; dividendsPaid += amount;
        (bool ok,) = msg.sender.call{value:amount}(""); require(ok,"Dividend send failed");
        emit DividendClaimed(msg.sender,amount);
    }
}

/// @notice Atomic deployment of two fixed implementations behind proxies with no upgrade functions.
contract QBBADeployment {
    QBBAVault public immutable vault;
    QBBAToken public immutable token;
    address public immutable deployer;
    constructor(address testnetRouter, bool quickTest) {
        require(block.chainid == 56 || block.chainid == 97 || block.chainid == 31337,"Unsupported chain");
        deployer = msg.sender;
        vault = QBBAVault(payable(address(new QBBAProxy(address(new QBBAVault()),""))));
        token = QBBAToken(payable(address(new QBBAProxy(address(new QBBAToken()),""))));
        vault.initialize(msg.sender,testnetRouter,quickTest,address(token),address(new QuicknetVerifier()));
        token.initialize(address(vault),testnetRouter,quickTest ? 530_000 ether : 1_000_000_000 ether);
    }
}
