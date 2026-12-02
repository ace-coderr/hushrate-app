// Test fixture: a hand-built tape with round numbers so every expected value can be checked by hand.
import test from "node:test";
import assert from "node:assert/strict";
import type { MarketTape } from "@hushrate/core";
import { decideFromTape, receiptsView, summarizeMarket } from "./tools.js";

const tape = {
  schema: 1, interval_start: "2026-01-01T00:00:00Z", recorded_at: "2026-01-01T00:07:00Z", block_height: 1, btc_usd: 100000,
  hashprice: { value_sats_per_ph_day: 40000, source: "public", label: "fixture", public_144: null, telegraph: null, public_at_telegraph_height: null },
  power: [
    { node: "A", day_ahead_usd_per_mwh: 30, day_ahead_interval: "x", real_time_usd_per_mwh: 50, real_time_interval: "x", telegraph: null, errors: [] },
    { node: "B", day_ahead_usd_per_mwh: 30, day_ahead_interval: "x", real_time_usd_per_mwh: null, real_time_interval: null, telegraph: null, errors: [] },
  ],
  spend: { paid_calls: 0, cost_usd: 0 }, wallet_usdc_after: null, notes: [],
} as unknown as MarketTape;

test("decide uses real-time when present and labels it", () => {
  // 10 MW at 20 J/TH = 500 PH/s -> $20,000/day revenue; 240 MWh * (50 + 10) = $14,400 cost.
  const r = decideFromTape(tape, { node: "A", power_mw: 10, efficiency_j_per_th: 20, power_adder_usd_per_mwh: 10 });
  assert.equal(r.decision, "RUN");
  assert.equal(r.inputs.power_basis, "real-time");
  assert.ok(Math.abs(r.margin_usd_per_day! - 5600) < 1e-6);
  assert.ok(Math.abs(r.breakeven_power_usd_per_mwh! - (20000 / 240 - 10)) < 1e-9);
});

test("decide falls back to day-ahead and labels it", () => {
  const r = decideFromTape(tape, { node: "B", power_mw: 10, efficiency_j_per_th: 20, power_adder_usd_per_mwh: 10 });
  assert.equal(r.inputs.power_basis, "day-ahead");
  assert.ok(Math.abs(r.margin_usd_per_day! - (20000 - 240 * 40)) < 1e-6);
});

test("unknown node holds", () => {
  const r = decideFromTape(tape, { node: "Z", power_mw: 10, efficiency_j_per_th: 20 });
  assert.equal(r.decision, "HOLD");
  assert.equal(r.margin_usd_per_day, null);
});

test("market summary labels the basis per node", () => {
  const s = summarizeMarket(tape);
  assert.deepEqual(s.power.map((p) => p.basis), ["real-time", "day-ahead"]);
});

test("receipts are newest first and the limit is clamped", () => {
  const rows = [{ at: "1" }, { at: "2" }, { at: "3" }];
  assert.deepEqual(receiptsView(rows, 2).map((r) => r.at), ["3", "2"]);
  assert.equal(receiptsView(rows, 0).length, 1);
});

test("market summary labels the BTC price source, and old tapes without btc read as public", () => {
  const old = summarizeMarket(tape);
  assert.equal(old.btc.source, "public");
  assert.match(old.btc.label, /predates/);
  const withBtc = summarizeMarket({ ...tape, btc: { value_usd: 100000, source: "telegraph", label: "x", public_usd: 99900, telegraph: { receipt_hash: "0xr", tx_hash: "0xt" } } } as unknown as MarketTape);
  assert.deepEqual([withBtc.btc.source, withBtc.btc.telegraph_receipt_hash, withBtc.btc.telegraph_tx_hash], ["telegraph", "0xr", "0xt"]);
});

// ---- power leg tool --------------------------------------------------------------------------------------------------------
import { pickPowerTrace, powerDecisionView, type PowerTraceLike } from "./tools.js";

const trace = {
  id: "t1", created_at: "2026-12-02T05:55:55Z", case: "run-1-live", disclaimer: "Testnet. No real energy was dispatched.",
  decision: { action: "RUN", reason: "x" }, site: { efficiency_j_per_th: 25, efficiency_label: "assumed" },
  interval: {}, inputs: { hashprice_usd_per_ph_day: 45 }, power: { used_usd_per_mwh: 60, used_source: "telegraph" }, reference: {},
  breakeven_usd_per_mwh: 75, // 45 / (0.024 x 25)
  receipts: [{ role: "hashprice", receipt_hash: "0xa", epoch_id: 1, billing_proof_url: "https://n/v1/blocks/1/deliveries/0xa", reused: false }, { role: "power", receipt_hash: "0xc", epoch_id: 1, billing_proof_url: "https://n/v1/blocks/1/deliveries/0xc", reused: true }],
  cost: { decision_cost_usd: 0.03 }, guards: { max_amount_per_payment_units: 30000, max_paid_calls_per_run: 3 },
} as unknown as PowerTraceLike;

test("power decision view returns receipts with billing proofs and the caps", () => {
  const v = powerDecisionView(trace);
  assert.equal(v.decision, "RUN");
  assert.equal(v.receipts.length, 2);
  assert.equal(v.receipts[1]!.billing_proof_url, "https://n/v1/blocks/1/deliveries/0xc");
  assert.equal(v.receipts[1]!.bought_by_this_run, false);
  assert.deepEqual([v.caps.max_amount_per_payment_usd, v.caps.max_paid_calls_per_run], [0.03, 3]);
  assert.match(v.note, /No real energy/);
});

test("power decision view recomputes the breakeven for another fleet on the recorded prices", () => {
  // 45 / (0.024 x 40) = 46.875 < 60: CURTAIL. 45 / (0.024 x 10) = 187.5 > 60: RUN.
  const slow = powerDecisionView(trace, 40);
  assert.equal(slow.decision, "CURTAIL");
  assert.ok(Math.abs(slow.breakeven_usd_per_mwh! - 46.875) < 1e-9);
  assert.equal(slow.recomputed_for_efficiency, 40);
  assert.equal(powerDecisionView(trace, 10).decision, "RUN");
});

test("a recorded HOLD stays HOLD when another efficiency is asked for", () => {
  const held = { ...trace, decision: { action: "HOLD", reason: "stale" }, power: { used_usd_per_mwh: null, used_source: null } } as unknown as PowerTraceLike;
  assert.equal(powerDecisionView(held, 10).decision, "HOLD");
});

test("the newest ordinary run is picked by default, or the one asked for", () => {
  const rows = [{ id: "a", file: "a.json", case: "run-1-live" }, { id: "b", file: "b.json", case: "run-2-replay" }, { id: "c", file: "c.json", case: "failure-stale-power-price" }];
  assert.equal(pickPowerTrace(rows)?.id, "b");
  assert.equal(pickPowerTrace(rows, "c")?.id, "c");
  assert.equal(pickPowerTrace(rows, "zzz"), null);
  assert.equal(pickPowerTrace([]), null);
});
