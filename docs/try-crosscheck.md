# Try one call in 5 minutes

Testnet only. Everything below uses Ethereum Sepolia test tokens; no real money.

Install command (nothing to install first, Node 20+):

```
npx -y https://ace-coderr.github.io/hushrate-app/hushrate-crosscheck-0.1.0.tgz
```

Add it to your MCP client as in [packages/crosscheck/README.md](../packages/crosscheck/README.md), then:

## 1. A dry run needs no funds and no key

Ask your agent: *"Use crosscheck_buy with intent CRYPTO_PRICE_USD, reference builtin btc_usd_mempool, maxUsd 0.02, dryRun true."* You get the live price ($0.01), the payee (Telegraph's escrow contract) and the chain (`eip155:11155111`). Nothing is signed or paid. `crosscheck_references` lists what you can compare against.

## 2. Fund a test wallet (only for a paid call)

1. Make a **new test wallet** and keep its key out of chat, commits and screenshots.
2. Get a little **Sepolia ETH** for gas from any Sepolia faucet.
3. Get test USDC (the escrow token, `0xcc194e1a843B658526D0D5C431f670028582Ae17`) from the [Anjoman faucet](https://anjoman.ai/dashboard/faucet).
4. **Deposit into Telegraph's escrow once.** Paid calls draw on this balance. The two calls are `approve(Diamond, amount)` on the token, then `depositUSDC(amount)` on the Diamond `0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b` (the calls that [scripts/fund-escrow.ts](../scripts/fund-escrow.ts) makes for Hushrate's own wallet; its record is `data/deposits.json`). With Foundry's `cast`, 1 USDC is `1000000`:

```
cast send 0xcc194e1a843B658526D0D5C431f670028582Ae17 "approve(address,uint256)" 0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b 1000000 --rpc-url https://ethereum-sepolia-rpc.publicnode.com --private-key $KEY
cast send 0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b "depositUSDC(uint256)" 1000000 --rpc-url https://ethereum-sepolia-rpc.publicnode.com --private-key $KEY
```

(These `cast` commands are the same two contract calls but were not run as written here; check the amounts before sending.)

## 3. Set the environment and make one paid call

In your client's `env` for the server: `CROSSCHECK_PRIVATE_KEY` (the test wallet's key) and `CROSSCHECK_WALLET` (its address). Then: *"Use crosscheck_buy with intent CRYPTO_PRICE_USD, reference builtin btc_usd_mempool, tolerance pct 0.005, maxUsd 0.02."*

You get a verdict (`accepted` if the bought BTC price is within 0.5% of mempool.space, `rejected` if not, in which case `usedValue` is mempool.space's), the receipt hash, the epoch and the billing-proof URL. Ask again within the same UTC hour and nothing is paid twice.

## 4. Verify the receipt

*"Use crosscheck_verify_receipt with this epoch and receiptHash."* A testnet epoch takes about an hour to be recorded, so right after the call the honest answer is **pending / no block recorded for this epoch**. Ask again later; the same URL can be opened in a browser.

## If something goes wrong

`held` is never an error you can ignore: the `reason` says why (no wallet, wrong wallet, cap, stale or missing reference, the node refused or failed). A refused or failed call is not billed.
