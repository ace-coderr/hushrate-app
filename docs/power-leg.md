# Power leg (ERCOT)

A third paid call joins the hashprice and BTC price: the real-time power price at an ERCOT settlement point. Together they give a breakeven and a **RUN / CURTAIL / HOLD** decision for a bitcoin mining fleet, with three receipts behind it.

**Testnet only (Ethereum Sepolia test USDC, Telegraph escrow rail). Started by hand with `npm run power`. The agent stays paused: no schedule, no workflow. A decision is a recommendation: no real energy was dispatched, and nothing was curtailed or started.**

## What it uses

| Piece | Value |
|---|---|
| Intent | `GRID_POWER_PRICE_GENERAL` (family `GRID_POWER_PRICE`), params `node_or_zone` and `interval_start` (UTC start of the interval) |
| Miner | **6022**, slug `pecos-ercot`, "Pecos ERCOT Power Prices": reads ERCOT's public API, real-time 15-minute prices at hubs and load zones such as `HB_WEST`, `LZ_WEST`; it answers only the exact interval asked for |
| Price | 10000 uUSDC = $0.01 per call, read from the live 402 challenge |
| Chain and contract | `eip155:11155111`; escrow contract (the Telegraph Diamond) read from the live 402 (`payTo`) and checked against the pin in `config/networks.json`: `0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b`; escrow token `0xcc194e1a843B658526D0D5C431f670028582Ae17` |
| Rail, wallet, signing, receipt | the existing ones, unchanged (`agent/src/x402.ts`): escrow, the configured wallet only, a signed message per call, a `receipt_hash` and an `epoch_id` |
| Evidence | `data/evidence/` (raw intent list, intent detail, miners, the reference and its screenshots) |

### Miner ids changed on 2026-12-02

The node's catalogue listed this miner as `7310042` on 1 Dec. On 2 Dec the node refused that id (HTTP 400 `retired_miner_id`, free, nothing paid) and said the id is the "YAML id of miner pecos-ercot, not a miner id: a miner's id is its on-chain registration id. Use 6022". It did the same for the two miners the agent already used. Same miners by slug, new ids: `zk-hashprice` 71083 → **4859**, `finwire-crypto-price` 7320 → **5406**, `metricwire-mining-hashprice-verify` 1900999013 → **4992**. `config/agent.json` was updated; receipts recorded earlier carry the old ids.

## The decision

```
hashprice ($/PH/day) = hashprice (sats/PH/day) / 1e8 × BTC/USD
breakeven ($/MWh)    = hashprice ($/PH/day) / (0.024 × fleet efficiency J/TH)
```

1 PH/s of fleet draws `efficiency` kW, so one PH/s for a day uses `efficiency × 0.024` MWh. RUN when the power price is below the breakeven, CURTAIL otherwise. **HOLD** when the power price is stale, missing or rejected (and cannot be replaced by ERCOT's own value), when a cap refused the purchase, or when hashprice, BTC price or the efficiency is missing. A **negative price is used exactly as published**, never clamped to zero.

**Fleet efficiency is an input.** The default is an assumed **25 J/TH, a round placeholder, not a measurement and not any real site**; every output that uses it says so. Pass `--efficiency` to change it. The Desk page has a box that recomputes the breakeven and the call on the recorded prices for another efficiency.

## The reference check

The paid price is compared with **ERCOT's own published real-time settlement-point price** for the same point and interval: the public page `real_time_spp.html`, Operating Day 12/01/2026, "Last Updated: Dec 01, 2026 23:32".

- **Where it comes from.** ERCOT's site (pages, `api.` and `data.` hosts) answered HTTP 403 from the build machine's network (an Incapsula firewall, evidence in `data/evidence/ercot-real_time_spp-403-2026-12-01.html`). The reference was therefore **transcribed from four phone screenshots** taken at 06:37 Lagos on 2 Dec (`data/evidence/ercot-rt-spp-20261201-0637lagos-1.png` to `-4.png`), labelled "ERCOT public page, transcribed from a phone screenshot at 06:37 Lagos on 2 Dec". Only the rows the runs use are transcribed, in `data/evidence/ercot-reference-2026-12-01.json`, each with its provenance. **No live ERCOT fetch exists in this repository**, because the page could not be fetched to build or test one against. A decision can therefore only be verified for an interval the reference covers.
- **The comparison** is exact at the page's two decimals, with a stated rounding tolerance of **0.005 $/MWh**. A mismatch rejects the paid value and the decision uses ERCOT's value (like the 1.41% BTC rejection in the earlier work). A paid price with no ERCOT value to check it against is never used: HOLD.
- **The page's time zone was determined, not assumed.** The page labels intervals by their end, in Central time. The capture note read the page as UTC; that did not hold, and the phone's own clock shows why: 06:37 in Lagos (UTC+1) is 05:37 UTC, which is 23:37 on the page's clock, so the page runs on Central standard time (UTC-6), and the "23:37 UTC" in the note was the page's clock. Two paid probes confirmed it (receipts in `data/receipts/`, `powerprobe-*`): `2026-12-01T23:15:00Z` returned **41.74**, which is the page's HB_WEST at "interval ending 1730" and not 21.71 (its 2330); `2026-12-02T05:15:00Z` returned **21.71**, the page's HB_WEST at "interval ending 2330". So "interval ending 2330" on operating day 12/01 is `interval_start` `2026-12-02T05:15:00Z` (the code converts with the real Central rules, daylight time included).

## One run

```
npm run power -- --zone HB_WEST [--interval <UTC start>] [--efficiency 25] [--replay] [--cap-units N] [--no-pay] [--dry]
```

1. Picks the interval (default: the newest row the reference has for the point) and looks up ERCOT's value.
2. **Stale check, before any spend.** An interval that ended more than 60 minutes ago is stale: HOLD, nothing bought. `--replay` skips only this check, for an interval that is already published and older; the trace says so.
3. **Cost and caps, before any spend.** Reads the live 402, prints chain, contract and price, then the cost table: which of the three receipts are already bought. Refuses over the per-payment cap (3 cents; `--cap-units` can only lower it) or more than 3 paid calls.
4. Buys what is missing: hashprice and BTC price through the existing agent (once per UTC hour, shared), the power price through the same escrow client (once per interval). A purchase already on disk is never paid for twice.
5. Checks the answer (settlement point, interval, market, currency, field status), compares it with ERCOT, evaluates the decision, writes `data/decisions/<id>.json`, updates `data/decisions/index.json`, then runs the free billing check and rebuilds the ledger.

The agent's paused state in `data/status.json` is kept by the run.

### The decision trace

One JSON per run: inputs (hashprice, BTC, efficiency and its label), source, interval (UTC and ERCOT labels, page zone, mode, age), the price paid, **three receipts** (hash, epoch, signal hash, miner, price, file, **billing-proof URL** `GET {node}/v1/blocks/{epoch}/deliveries/{receiptHash}`), the ERCOT reference value, the deviation, the verdict, the decision and its reason, cost (spent this run, and the cost of every receipt it rests on), latency, the payment terms from the live 402 and the guards in force.

## Runs and results (2 Dec 2026)

| Run | Interval | Result | Notes |
|---|---|---|---|
| 1 · live | HB_WEST, 2026-12-02T05:15Z (ERCOT "ending 2330") | **RUN**: 21.71 = ERCOT 21.71, breakeven 43.41 | bought hashprice and BTC; the power receipt was the second probe's |
| 2 · replay | HB_WEST, 2026-12-01T23:15Z ("ending 1730") | **RUN**: 41.74 = ERCOT 41.74, breakeven 43.41 | replay of a published interval; all three receipts reused |
| 3 · live | LZ_WEST, 2026-12-02T05:15Z ("ending 2330") | **RUN**: 21.66 = ERCOT 21.66, breakeven 43.41 | one new power purchase |

Receipt hashes, billing-proof links and the full numbers are in each trace under `data/decisions/` and on the Desk page. Hashprice 43,522 sats/PH/day at BTC $59,842.70 gave $26.04 per PH/day, so 43.41 $/MWh at the assumed 25 J/TH. All three were RUN, so no CURTAIL appears in the recorded runs; CURTAIL is covered by tests and by the efficiency box.

### Failure cases, run for real

| Case | What was run | Result |
|---|---|---|
| Negative price | HB_PAN, interval ending 0100 on 12/01 (replay): ERCOT published −0.05, Telegraph returned −0.05 | **RUN**, price used as −0.05, not clamped. A barely negative hub price, not a deep one |
| Stale power price | the 23:15Z interval, no `--replay`, 389.7 minutes after it ended (limit 60) | **HOLD**, nothing bought |
| Provider mismatch vs ERCOT | the real 41.74 answer for 23:15Z, checked with the page's clock read as UTC (the probing mistake), so ERCOT's value was 21.71 | rejected (differs by 20.03), ERCOT's 21.71 used, **RUN**. **Not a provider fault**: it reproduces my own zone mistake on purpose, and the trace says so. A real provider disagreement did not occur in these runs |
| Budget cap breach | a power interval to buy with `--cap-units 5000` against the live $0.01 (10000 uUSDC) quote | refused before signing, **HOLD**, nothing paid |

## Cost and time

- **$0.03 per decision** when all three receipts are bought, **$0.01** for another interval in the same UTC hour (hashprice and BTC are shared). The two timezone probes were $0.02. Total spent on 2 Dec for this leg: **$0.06** (two probes, hashprice, BTC, LZ_WEST, HB_PAN), inside the $0.10 limit.
- **Time.** The node answered the four ERCOT power calls in a median of **0.93 s** (its own reported duration, 0.3 to 2.4 s). The whole command took a median of **18.7 s** over the three runs (0.9 s with everything cached, 18.7 s with one purchase, 89 s when it had to buy hashprice and BTC through the existing agent, which also fetches CAISO prices between waits). Command time includes the free billing check.

## Limits

- The reference is a transcription of a snapshot, not a live feed, and covers only the intervals transcribed. Freshness for a live decision would need a live ERCOT fetch from a network that can reach ERCOT.
- Live runs 1 and 3 are for intervals that ended about 25 minutes before the run; runs 2 and the negative-price case are replays of published intervals, and pair that old power price with the current hashprice. The traces say `replay`.
- A decision uses one settlement point and one interval; it is not a forecast and ignores ramp, restart and contract costs. Not financial advice.
- Billing proofs return 404 until the escrow epoch is recorded (about an hour on the testnet). Their status is in `data/billing.json` and on the Receipts page.
- The MCP tool `hushrate_power_decision` returns recorded decisions; the MCP server holds no key and makes no payment.
