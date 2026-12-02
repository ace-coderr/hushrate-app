# hushrate-crosscheck

An MCP server (stdio) that **buys one answer from the Telegraph network through its escrow rail, checks it against a truth source you name, and tells you whether to trust it**, with a receipt and a billing-proof link. **Testnet only** (Ethereum Sepolia test USDC); nothing here touches real money.

```
npx -y https://ace-coderr.github.io/hushrate-app/hushrate-crosscheck-0.1.0.tgz
```

No npm account is involved: the package is a single bundled file served from GitHub Pages. Needs Node 20 or newer.

## What it adds

Telegraph's own MCP server lets an agent ask the network. This tool is about **whether to believe the answer**, and about **not overspending**. It adds:

- **Verification against a named truth source.** Every paid answer is compared with a reference and gets a verdict: `accepted` (within tolerance), `rejected` (outside it; `usedValue` is then the reference, not the purchase) or `held` (anything unclear, including a stale or missing reference). A held answer is never trusted.
- **Spend caps.** A per-call cap (`maxUsd`, hard maximum $0.03 unless you raise it in the environment) and a per-session cap (default $0.10). A quote above the cap is refused before anything is signed.
- **Same-hour cache.** The same request in the same UTC hour is the same fact and is paid for once.
- **Only your wallet.** Paid calls are refused unless the key controls the address you configured. The key comes only from the environment, never from tool input, and is never printed.
- **A billing proof.** Every purchase returns its `receiptHash`, `epoch` and the node's billing-proof URL; `crosscheck_verify_receipt` checks it, and says honestly when it is still pending.

I have not audited Telegraph's own MCP server; the list above is what this one does, not a claim about what the other lacks.

## Tools

| Tool | What it does |
|---|---|
| `crosscheck_buy` | Buys one answer and returns `{ answer, referenceValue, referenceSource, deviation, verdict, usedValue, receiptHash, epoch, billingProofUrl, costUsd, latencyMs, chain, escrowContract, reason, ... }`. With `dryRun: true` it reads only the **free** unpaid 402 quote (price, payee, chain) and never signs or pays, so it works with no funds and no key. |
| `crosscheck_verify_receipt` | Free, read-only: `GET /v1/blocks/{epoch}/deliveries/{receiptHash}`. Returns the proof, or "pending / no block recorded for this epoch" (a testnet epoch takes about an hour to be recorded). |
| `crosscheck_references` | Lists the builtin references and what each compares against. |

### References

`reference` is one of:

- `{ "type": "builtin", "id": "btc_usd_mempool" }`: the bought BTC/USD price against the live mempool.space price, default tolerance 0.5%.
- `{ "type": "builtin", "id": "hashprice_block_mempool" }`: the bought hashprice against the public hashprice of the **same block**, recomputed from the block's reward and difficulty, default tolerance 1%. A miner answer for a different block is rejected.
- `{ "type": "value", "value": 21.71, "source": "ERCOT real_time_spp page, HB_WEST, interval ending 2330", "asOf": "2026-12-02T05:35:00Z" }`: a value you supply, with its source and time. Older than `CROSSCHECK_MAX_REF_AGE_MIN` (60) means `held`.
- `{ "type": "url", "url": "https://...", "jsonPath": "data.price" }`: fetched at call time; `held` if unreachable or there is no number at the path.

Those two builtins are the only ones, because they are the only ones implemented and tested here (they are the checks Hushrate already runs). There is **no ERCOT parser**; ERCOT and any other source go through `value` or `url`, with the source and time labelled by you.

`tolerance` is `{ "pct": 0.005 }` (0.5%) and/or `{ "abs": 0.5 }`; an answer passes if either bound holds. It is required for `value` and `url` references.

When `minerId` is omitted, the intent must be in the node's **live** intent list (`GET /engine/v1/intents`); builtin miners are found in the live miner list by slug (the node renumbered its miners on 2 Dec 2026, so ids are never hardcoded), and other requests are routed by the node. The chain and escrow contract come from the live 402 and are printed in every result; the contract must equal the pin (the Sepolia Telegraph Diamond) or nothing is signed.

## Configuration (environment)

| Variable | Meaning |
|---|---|
| `CROSSCHECK_PRIVATE_KEY` | Private key of a **test** wallet. Only for paid calls. Never put it in tool input. |
| `CROSSCHECK_WALLET` | The address that key must control; paid calls are refused otherwise. |
| `CROSSCHECK_SESSION_CAP_USD` | Total this server process may spend. Default `0.10`. |
| `CROSSCHECK_ALLOW_ABOVE_USD` | Raises the $0.03 per-call hard cap. Leave unset to keep it. |
| `CROSSCHECK_MAX_REF_AGE_MIN` | Maximum age of a `value` reference. Default `60`. |
| `CROSSCHECK_CACHE_DIR` | Same-hour cache folder. Default `~/.hushrate-crosscheck`. |
| `CROSSCHECK_NODE` | Telegraph node. Default `https://devnode.telegraphprotocol.com`. |

See `.env.example`. Paid calls draw on the wallet's **escrow balance** at Telegraph, which must be funded first: see [docs/try-crosscheck.md](../../docs/try-crosscheck.md).

## Add it to a client

Claude Desktop (`claude_desktop_config.json`), Claude Code (`.mcp.json` or `claude mcp add`) use the same shape:

```json
{
  "mcpServers": {
    "hushrate-crosscheck": {
      "command": "npx",
      "args": ["-y", "https://ace-coderr.github.io/hushrate-app/hushrate-crosscheck-0.1.0.tgz"],
      "env": {
        "CROSSCHECK_PRIVATE_KEY": "<test wallet key, only for paid calls>",
        "CROSSCHECK_WALLET": "<its address>",
        "CROSSCHECK_SESSION_CAP_USD": "0.05"
      }
    }
  }
}
```

For dry runs and receipt checks only, leave `env` out: no key and no funds are needed. Claude Code one-liner: `claude mcp add hushrate-crosscheck -- npx -y https://ace-coderr.github.io/hushrate-app/hushrate-crosscheck-0.1.0.tgz`.

If `npx` cannot run the URL on your setup, download the tarball, then `npx -y ./hushrate-crosscheck-0.1.0.tgz`, or unpack it and run `node package/dist/index.js` (it is one self-contained file).

## Limits, plainly

- **Testnet only.** Telegraph's mainnet is not available as of this writing; the escrow contract and network are pinned to Ethereum Sepolia.
- A verdict is only as good as the reference. A reference you supply is trusted as labelled; `crosscheck` checks its age, not its truth.
- Only escrow is supported (no per-call settlement rail), so the wallet must have deposited test USDC into Telegraph's escrow first.
- The same-hour cache is keyed on node, miner, intent and params; it saves money when one fact is asked twice in an hour, and the second answer is re-checked against a fresh reference.
- The session cap counts only this process; the cache folder is shared, so a second process in the same hour reuses a purchase rather than paying again.
- It buys one answer per call and does not pick the best miner for you.
- No claims of adoption: this is a small tool, tested offline with fakes and run live once (see `data/evidence/crosscheck-live-*.json`).
