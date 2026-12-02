// Power leg tests. Every expected number is worked out by hand in the comment next to it.
import test from "node:test";
import assert from "node:assert/strict";
import {
  breakevenUsdPerMwh, ercotIntervalStartUtc, referenceFor, compareToReference, planPurchases, evaluatePower, paidAnswerProblem,
  type ErcotReference, type PowerFacts, type PaidPower,
} from "./power.js";

const ref: ErcotReference = {
  source: "fixture", page_zone: "America/Chicago",
  rows: [
    { operating_day: "2026-12-01", interval_ending: "2330", values: { HB_WEST: 21.71, LZ_WEST: 21.66 } },
    { operating_day: "2026-12-01", interval_ending: "1730", values: { HB_WEST: 41.74 } },
    { operating_day: "2026-12-01", interval_ending: "0100", values: { HB_PAN: -0.05 } },
    { operating_day: "2026-12-01", interval_ending: "2400", values: { HB_WEST: 20 } },
  ],
};

// ---- breakeven --------------------------------------------------------------------------------------------------------
test("breakeven = hashprice / (0.024 x efficiency)", () => {
  // $45 per PH/day at 25 J/TH: 25 kW per PH/s x 24 h = 0.6 MWh per PH/day, so 45 / 0.6 = 75 $/MWh.
  assert.ok(Math.abs(breakevenUsdPerMwh(45, 25)! - 75) < 1e-9);
  // $60 at 20 J/TH: 0.48 MWh, 60 / 0.48 = 125.
  assert.ok(Math.abs(breakevenUsdPerMwh(60, 20)! - 125) < 1e-9);
});

test("breakeven is null for unusable inputs", () => {
  for (const [h, e] of [[0, 25], [-1, 25], [45, 0], [45, -3], [null, 25], [45, null], [NaN, 25], [undefined, 25]] as const) assert.equal(breakevenUsdPerMwh(h, e), null);
});

// ---- ERCOT interval and time zone ------------------------------------------------------------------------------------
test("ERCOT 'interval ending' on a Central standard-time day becomes a UTC start", () => {
  assert.equal(ercotIntervalStartUtc("2026-12-01", "2330"), "2026-12-02T05:15:00Z"); // 23:30 CST = 05:30Z, start 15 min earlier
  assert.equal(ercotIntervalStartUtc("2026-12-01", "1730"), "2026-12-01T23:15:00Z"); // 17:30 CST = 23:30Z
  assert.equal(ercotIntervalStartUtc("2026-12-01", "2400"), "2026-12-02T05:45:00Z"); // 24:00 CST = 06:00Z
});

test("daylight time moves the offset by an hour", () => {
  assert.equal(ercotIntervalStartUtc("2026-07-01", "1200"), "2026-07-01T16:45:00Z"); // 12:00 CDT = 17:00Z
});

test("the reference is looked up by settlement point and interval, in the page's own zone", () => {
  assert.equal(referenceFor(ref, "HB_WEST", "2026-12-02T05:15:00Z")?.value, 21.71);
  assert.equal(referenceFor(ref, "LZ_WEST", "2026-12-02T05:15:00Z")?.value, 21.66);
  assert.equal(referenceFor(ref, "HB_WEST", "2026-12-01T23:15:00Z")?.value, 41.74);
  assert.equal(referenceFor(ref, "HB_PAN", "2026-12-01T06:45:00Z")?.value, -0.05); // 00:45 CST start, "ending 0100"
  assert.equal(referenceFor(ref, "HB_WEST", "2026-12-02T05:45:00Z")?.interval_ending, "2400"); // ends at midnight: previous day, 2400
});

test("reading the page's clock as UTC finds a different row (the mistake made while probing)", () => {
  assert.equal(referenceFor(ref, "HB_WEST", "2026-12-01T23:15:00Z", "UTC")?.value, 21.71); // wrongly lands on 'ending 2330'
});

test("no row for the point or the interval: null, never a neighbour", () => {
  assert.equal(referenceFor(ref, "HB_NORTH", "2026-12-02T05:15:00Z"), null);
  assert.equal(referenceFor(ref, "HB_WEST", "2026-12-02T05:00:00Z"), null);
});

// ---- the comparator -------------------------------------------------------------------------------------------------
test("exact match at two decimals, with a stated rounding tolerance of half a cent", () => {
  assert.equal(compareToReference(21.71, 21.71).match, true);
  assert.equal(compareToReference(21.714, 21.71).match, true);   // 0.004 <= 0.005
  assert.equal(compareToReference(21.72, 21.71).match, false);   // 0.01 is a real difference
  assert.equal(compareToReference(-0.05, -0.05).match, true);    // negatives compare as published
  const c = compareToReference(41.74, 21.71);
  assert.equal(c.match, false);
  assert.equal(c.abs_diff, 20.03);
  assert.ok(Math.abs(c.rel_diff! - 20.03 / 21.71) < 1e-9);
});

// ---- the decision ------------------------------------------------------------------------------------------------------
const NOW = "2026-12-02T05:55:00Z";
const paidOk = (value: number, over: Partial<PaidPower> = {}): PaidPower => ({ http_status: 200, value, returned_zone: "HB_WEST", returned_interval_start: "2026-12-02T05:15:00.000Z", market: "real-time", currency: "USD", field_ok: true, ...over });
// 26.04497 $/PH/day: 43522.383945 sats at 59842.7 $/BTC. Breakeven at 25 J/TH = 26.04497 / 0.6 = 43.408...
const facts = (over: Partial<PowerFacts> = {}): PowerFacts => ({
  zone: "HB_WEST", interval_start: "2026-12-02T05:15:00Z", now: NOW, replay: false, max_age_min: 60,
  hashprice_sats_per_ph_day: 43522.383945, btc_usd: 59842.7, efficiency_j_per_th: 25,
  paid: paidOk(21.71), reference: 21.71, budget_refusal: null, ...over,
});

test("price below breakeven: RUN, with the breakeven and headroom", () => {
  const e = evaluatePower(facts());
  assert.equal(e.action, "RUN");
  assert.equal(e.verdict, "match");
  assert.equal(e.power_source, "telegraph");
  assert.ok(Math.abs(e.hashprice_usd_per_ph_day! - 26.044969657) < 1e-6);
  assert.ok(Math.abs(e.breakeven_usd_per_mwh! - 43.408282762) < 1e-6);
  assert.ok(Math.abs(e.headroom_usd_per_mwh! - (43.408282762 - 21.71)) < 1e-6);
});

test("price above breakeven: CURTAIL; equal to breakeven: CURTAIL (no margin to run on)", () => {
  assert.equal(evaluatePower(facts({ paid: paidOk(80), reference: 80 })).action, "CURTAIL");
  const be = evaluatePower(facts()).breakeven_usd_per_mwh!;
  assert.equal(evaluatePower(facts({ paid: paidOk(be), reference: be, tolerance: 1 })).action, "CURTAIL");
});

test("a faster fleet raises the breakeven and can flip CURTAIL to RUN", () => {
  // 80 $/MWh: at 25 J/TH breakeven 43.4 -> CURTAIL. At 10 J/TH breakeven = 26.04497 / 0.24 = 108.5 -> RUN.
  assert.equal(evaluatePower(facts({ paid: paidOk(80), reference: 80, efficiency_j_per_th: 25 })).action, "CURTAIL");
  assert.equal(evaluatePower(facts({ paid: paidOk(80), reference: 80, efficiency_j_per_th: 10 })).action, "RUN");
});

// failure case 1: negative price
test("FAILURE negative price: used exactly as published, never clamped to zero", () => {
  const e = evaluatePower(facts({ paid: paidOk(-0.05, { returned_zone: "HB_WEST" }), reference: -0.05 }));
  assert.equal(e.action, "RUN");
  assert.equal(e.power_used_usd_per_mwh, -0.05);
  assert.ok(Math.abs(e.headroom_usd_per_mwh! - (e.breakeven_usd_per_mwh! + 0.05)) < 1e-6); // being paid to consume widens the headroom
  const deep = evaluatePower(facts({ paid: paidOk(-250), reference: -250 }));
  assert.equal(deep.power_used_usd_per_mwh, -250);
  assert.equal(deep.action, "RUN");
});

// failure case 2: stale
test("FAILURE stale power price: HOLD, and the reason says how old", () => {
  const e = evaluatePower(facts({ now: "2026-12-02T08:00:00Z" })); // interval ended 05:30Z: 150 minutes
  assert.equal(e.action, "HOLD");
  assert.equal(e.stale, true);
  assert.match(e.reason, /stale.*150\.00 minutes.*limit 60/);
});

test("a replay of a published interval skips only the freshness check", () => {
  const e = evaluatePower(facts({ now: "2026-12-02T08:00:00Z", replay: true }));
  assert.equal(e.action, "RUN");
  assert.equal(e.stale, false);
});

test("an interval that has not ended has no published price: HOLD", () => {
  const e = evaluatePower(facts({ now: "2026-12-02T05:20:00Z" }));
  assert.equal(e.action, "HOLD");
  assert.match(e.reason, /not ended/);
});

// failure case 3: provider mismatch
test("FAILURE provider mismatch vs ERCOT: rejected, ERCOT's value is used", () => {
  const e = evaluatePower(facts({ paid: paidOk(41.74), reference: 21.71 }));
  assert.equal(e.verdict, "mismatch_reference_used");
  assert.equal(e.power_source, "ercot_reference");
  assert.equal(e.power_used_usd_per_mwh, 21.71);
  assert.equal(e.deviation_abs, 20.03);
  assert.equal(e.action, "RUN");
  assert.match(e.reason, /rejected, using ERCOT/);
});

test("a mismatch can change the decision: the reference decides, not the provider", () => {
  const e = evaluatePower(facts({ paid: paidOk(5), reference: 90 })); // provider says cheap, ERCOT says expensive
  assert.equal(e.action, "CURTAIL");
  assert.equal(e.power_used_usd_per_mwh, 90);
});

test("a paid answer for the wrong point, interval, market or currency is rejected like a mismatch", () => {
  const f = facts();
  assert.match(paidAnswerProblem(f, paidOk(21.71, { returned_zone: "LZ_WEST" }))!, /LZ_WEST/);
  assert.match(paidAnswerProblem(f, paidOk(21.71, { returned_interval_start: "2026-12-02T05:30:00.000Z" }))!, /interval/);
  assert.match(paidAnswerProblem(f, paidOk(21.71, { market: "day-ahead" }))!, /market/);
  assert.match(paidAnswerProblem(f, paidOk(21.71, { currency: "EUR" }))!, /currency/);
  assert.match(paidAnswerProblem(f, paidOk(21.71, { field_ok: false }))!, /not mark/);
  assert.equal(paidAnswerProblem(f, paidOk(21.71)), null);
  const e = evaluatePower(facts({ paid: paidOk(33, { returned_zone: "LZ_WEST" }) }));
  assert.equal(e.power_source, "ercot_reference");
  assert.equal(e.power_used_usd_per_mwh, 21.71);
});

test("no reference: an unverified paid price is never used, HOLD", () => {
  const e = evaluatePower(facts({ reference: null }));
  assert.equal(e.action, "HOLD");
  assert.equal(e.verdict, "rejected_no_reference");
  assert.equal(e.power_used_usd_per_mwh, null);
});

test("missing or failed power call: HOLD", () => {
  assert.equal(evaluatePower(facts({ paid: null })).action, "HOLD");
  const failed = evaluatePower(facts({ paid: paidOk(0, { http_status: 502, value: null }) }));
  assert.equal(failed.action, "HOLD");
  assert.match(failed.reason, /missing/);
});

test("missing hashprice or BTC price, or a bad efficiency: HOLD, never a guess", () => {
  assert.equal(evaluatePower(facts({ hashprice_sats_per_ph_day: null })).action, "HOLD");
  assert.equal(evaluatePower(facts({ btc_usd: null })).action, "HOLD");
  assert.equal(evaluatePower(facts({ efficiency_j_per_th: 0 })).action, "HOLD");
});

// failure case 4: budget cap
test("FAILURE budget cap breach: HOLD with the refusal, before any payment", () => {
  const e = evaluatePower(facts({ paid: null, budget_refusal: "budget cap: the quote is above the cap" }));
  assert.equal(e.action, "HOLD");
  assert.match(e.reason, /budget cap/);
});

test("planPurchases: three calls fit the caps, and a cached purchase is not planned again", () => {
  const p = planPurchases({ haveHashprice: false, haveBtc: false, havePower: false, quoteUnits: 10000n, capUnits: 30000n, maxCalls: 3 });
  assert.deepEqual([p.ok, p.needed, p.cost_units], [true, 3, 30000n]);
  const cached = planPurchases({ haveHashprice: true, haveBtc: true, havePower: false, quoteUnits: 10000n, capUnits: 30000n, maxCalls: 3 });
  assert.deepEqual([cached.ok, cached.needed, cached.cost_units], [true, 1, 10000n]);
  assert.equal(planPurchases({ haveHashprice: true, haveBtc: true, havePower: true, quoteUnits: 10000n, capUnits: 30000n, maxCalls: 3 }).needed, 0);
});

test("planPurchases refuses a quote above the per-payment cap and more calls than the per-run cap", () => {
  const over = planPurchases({ haveHashprice: true, haveBtc: true, havePower: false, quoteUnits: 10000n, capUnits: 5000n, maxCalls: 3 });
  assert.equal(over.ok, false);
  assert.match(over.reason!, /per-payment cap of 5000/);
  const tooMany = planPurchases({ haveHashprice: false, haveBtc: false, havePower: false, quoteUnits: 10000n, capUnits: 30000n, maxCalls: 2 });
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.reason!, /3 paid calls needed, the per-run cap is 2/);
  // exactly the 3-cent cap is allowed; one unit above is not
  assert.equal(planPurchases({ haveHashprice: true, haveBtc: true, havePower: false, quoteUnits: 30000n, capUnits: 30000n, maxCalls: 3 }).ok, true);
  assert.equal(planPurchases({ haveHashprice: true, haveBtc: true, havePower: false, quoteUnits: 30001n, capUnits: 30000n, maxCalls: 3 }).ok, false);
});
