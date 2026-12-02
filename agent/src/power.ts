// Power leg: one manual run = one RUN / CURTAIL / HOLD decision for a bitcoin mining fleet, backed by three paid receipts
// (hashprice, BTC price, ERCOT power price) on the existing escrow rail. Never scheduled; nothing here runs by itself.
//
//   tsx src/power.ts [--zone HB_WEST] [--interval <UTC start>] [--efficiency 25] [--replay] [--no-pay] [--dry]
//                    [--cap-units N] [--page-zone UTC] [--case <label>]
//
// The power price is bought from the Telegraph miner for ERCOT (GRID_POWER_PRICE_GENERAL) and checked against ERCOT's own
// published real-time price for the same settlement point and interval (a saved reference, see data/evidence). A mismatch is
// rejected and ERCOT's value is used. No real energy is dispatched: the decision is a recommendation, never an action.
//
// Guards, all the existing ones: 3 cents per payment, at most 3 paid calls per run, the same-hour cache (hashprice and BTC are
// never bought twice in an hour, a power interval is never bought twice), only the configured wallet, only the pinned Diamond.
// --cap-units can only LOWER the per-payment cap. --replay evaluates an interval that is already published and older than the
// freshness limit; the trace says so.
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  evaluatePower, referenceFor, planPurchases, checkEscrowOffer, ercotIntervalStartUtc, intervalEndMs, ERCOT_ZONE, DEFAULT_FLEET_EFFICIENCY_J_PER_TH,
  type ErcotReference, type EscrowOption, type MarketTape, type PaidPower, type TelegraphCall,
} from "@hushrate/core";
import { keyOf, settledReceipt } from "./dedupe.js";
import { purchasesThisHourFromDisk } from "./guard.js";
import { loadNetwork } from "./network.js";
import { checkBilling } from "./billing.js";
import { writeLedger } from "./ledger.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const argv = process.argv;
const arg = (n: string, d?: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const has = (n: string) => argv.includes(`--${n}`);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const readJson = <T>(rel: string): T | null => { try { return JSON.parse(readFileSync(`${ROOT}${rel}`, "utf8")) as T; } catch { return null; } };
const dry = has("dry"), noPay = has("no-pay"), replay = has("replay");
const usd = (units: bigint | number) => Number(units) / 1e6;

interface ReceiptRef {
  role: "hashprice" | "btc" | "power";
  intent: string; miner_id: string | null; miner_name: string | null;
  receipt_hash: string | null; epoch_id: number | null; signal_hash: string | null;
  price_paid_usd: number | null; receipt_file: string | null; billing_proof_url: string | null;
  /** True when this run did not pay for it: it was bought earlier (same hour for hashprice and BTC, same interval for power). */
  reused: boolean;
  accepted: boolean | null; note?: string;
}

/** A settled escrow receipt already on disk for exactly this request (the same-interval cache). */
function findSettled(c: { minerId: string; intent: string; params: Record<string, unknown> }): string | null {
  const dir = `${ROOT}data/receipts`;
  if (!existsSync(dir)) return null;
  const key = keyOf(c);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    try { const r = JSON.parse(readFileSync(`${dir}/${f}`, "utf8")); if (settledReceipt(r) && r.idempotency_key === key && r.http_status === 200) return f; } catch { /* unreadable */ }
  }
  return null;
}

async function main(): Promise<void> {
  const t0 = Date.now();
  const net = loadNetwork();
  const cfg = JSON.parse(readFileSync(`${ROOT}config/agent.json`, "utf8"));
  const pl = cfg.power_leg;
  const ref = readJson<ErcotReference & { captured_at: string; page_last_updated: string }>(arg("reference", pl.reference_file)!);
  if (!ref) throw new Error("ERCOT reference file is missing or unreadable");
  const zone = arg("zone", pl.default_zone)!;
  const effArg = arg("efficiency");
  const efficiency = effArg !== undefined ? Number(effArg) : pl.default_efficiency_j_per_th as number;
  const effLabel = effArg !== undefined ? "given by the caller (a user input, not a measured site)" : `assumed default ${DEFAULT_FLEET_EFFICIENCY_J_PER_TH} J/TH; a placeholder, not a real site`;
  const pageZone = arg("page-zone", ref.page_zone)!;
  const now = new Date();
  const hourIso = new Date(Math.floor(now.getTime() / 3600000) * 3600000).toISOString().replace(".000Z", "Z");

  // The interval: given as a UTC start, else the newest row the reference has for this settlement point.
  let start = arg("interval");
  if (!start) {
    const rows = ref.rows.filter((r) => Number.isFinite(r.values[zone] as number)).sort((a, b) => (a.operating_day + a.interval_ending).localeCompare(b.operating_day + b.interval_ending));
    const last = rows[rows.length - 1];
    if (!last) throw new Error(`the reference has no row for ${zone}`);
    start = ercotIntervalStartUtc(last.operating_day, last.interval_ending, ref.page_zone);
  }
  const params = { node_or_zone: zone, interval_start: start };
  const hit = referenceFor(ref, zone, start, pageZone);
  const stampId = now.toISOString().replace(/[:.]/g, "-").replace(/-\d{3}Z$/, "Z");
  console.log(`Power leg run ${stampId}: ${zone} interval ${start} (ERCOT page row ${hit ? `${hit.operating_day} ending ${hit.interval_ending}, ${hit.value}` : "none in the reference"}); testnet, escrow rail, no real energy dispatched`);

  const zoneNote = pageZone !== ref.page_zone ? [`the ERCOT page's clock was read as ${pageZone} on purpose (the established zone is ${ref.page_zone}). This reproduces the zone mistake made while probing: a mismatch here is not a provider fault.`] : [];
  const baseFacts = { zone, interval_start: start, now: now.toISOString(), replay, max_age_min: pl.max_age_minutes as number, efficiency_j_per_th: efficiency, reference: hit?.value ?? null, tolerance: pl.rounding_tolerance_usd_per_mwh as number };
  const receipts: ReceiptRef[] = [];
  let tape: MarketTape | null = null;
  let paid: PaidPower | null = null;
  let budgetRefusal: string | null = null;
  let spentUnits = 0n;
  let powerMs: number | null = null;
  let payment: Record<string, unknown> = { network: net.caip2, escrow_token: net.escrow?.token ?? null, escrow_diamond_pinned: net.escrow?.diamond ?? null, rail: null };
  const guards: Record<string, unknown> = { max_amount_per_payment_units: Number(net.max_amount_per_payment), max_paid_calls_per_run: net.max_paid_calls_per_run, wallet: net.expected_wallet };
  const notes: string[] = [...zoneNote];
  const billingUrl = (epoch: number | null, h: string | null) => (epoch !== null && h ? `${net.telegraph_node}/v1/blocks/${epoch}/deliveries/${h}` : null);

  // ---- 1. stale or future interval: decided before anything is bought --------------------------------------------------
  const pre = evaluatePower({ ...baseFacts, hashprice_sats_per_ph_day: null, btc_usd: null, paid: null, budget_refusal: null });
  const stopEarly = pre.stale || (pre.age_minutes !== null && pre.age_minutes < 0);

  if (!stopEarly) {
    // ---- 2. cost and caps, before any spend ----------------------------------------------------------------------------
    const bought = purchasesThisHourFromDisk(ROOT, hourIso);
    const powerFile = findSettled({ minerId: pl.miner, intent: pl.intent, params });
    const capUnits = BigInt(Math.min(Number(net.max_amount_per_payment), Number(arg("cap-units", net.max_amount_per_payment))));
    guards.cap_used_units = Number(capUnits);
    guards.same_hour_cache = { hashprice_already_bought: bought.hashprice, btc_already_bought: bought.btc, power_interval_already_bought: !!powerFile };
    let quote = 10000n;
    let x402: typeof import("./x402.js") | null = null;
    if (!noPay && !(bought.hashprice && bought.btc && powerFile)) {
      x402 = await import("./x402.js"); // loads the signing key and refuses any wallet but the configured one
      const accepts = (await x402.previewChallenge(pl.miner, pl.intent, params)) as unknown as EscrowOption[] | null;
      const offer = x402.ESCROW_PIN ? checkEscrowOffer(accepts, x402.ESCROW_PIN, capUnits, `/v1/ask/${pl.miner}`) : ({ state: "absent" } as const);
      if (offer.state === "ok") {
        quote = offer.amount;
        payment = { ...payment, rail: "escrow", pay_to_from_402: offer.to, price_uusdc_from_402: offer.amount.toString(), resource: `/v1/ask/${pl.miner}` };
        console.log(`payment terms (live 402): chain ${net.caip2}, escrow contract ${offer.to}, token ${net.escrow?.token}, ${offer.amount} uUSDC per call`);
      } else if (offer.state === "refused") {
        const o = (accepts ?? []).find((a) => a.scheme === "escrow");
        if (o?.amount) quote = BigInt(o.amount);
        payment = { ...payment, rail: "escrow", pay_to_from_402: o?.payTo ?? null, price_uusdc_from_402: o?.amount ?? null, refused: offer.reason };
        console.log(`payment terms (live 402): chain ${net.caip2}, escrow contract ${o?.payTo ?? "n/a"}, ${o?.amount ?? "?"} uUSDC per call; REFUSED: ${offer.reason}`);
        budgetRefusal = `budget cap: ${offer.reason} (cap ${capUnits} uUSDC per payment). Nothing was signed or paid.`;
      } else budgetRefusal = "payment terms: the node offers no escrow payment for this request. Nothing was paid.";
    }
    const plan = planPurchases({ haveHashprice: bought.hashprice, haveBtc: bought.btc, havePower: !!powerFile, quoteUnits: quote, capUnits, maxCalls: net.max_paid_calls_per_run });
    console.log(`cost table: ${plan.needed} paid call(s) needed x $${usd(quote).toFixed(2)} = $${usd(plan.cost_units).toFixed(2)} (hashprice ${bought.hashprice ? "cached this hour" : "to buy"}, BTC ${bought.btc ? "cached this hour" : "to buy"}, power ${powerFile ? "cached for this interval" : "to buy"}); caps: ${usd(capUnits)} USD per payment, ${net.max_paid_calls_per_run} calls per run`);
    if (!plan.ok && !budgetRefusal) budgetRefusal = `${plan.reason}. Nothing was paid.`;
    if (noPay && plan.needed > 0) budgetRefusal = budgetRefusal ?? "run with --no-pay: nothing bought";

    if (!budgetRefusal) {
      // ---- 3. hashprice and BTC price: the existing agent buys what this hour is missing -----------------------------------
      if (!bought.hashprice || !bought.btc) {
        const before = existsSync(`${ROOT}data/status.json`) ? readFileSync(`${ROOT}data/status.json`, "utf8") : null;
        console.log("buying the missing hashprice / BTC price with the existing agent (npm run agent)...");
        const r = spawnSync("npx", ["tsx", "src/agent.ts"], { cwd: `${ROOT}agent`, stdio: "inherit", shell: true, env: process.env });
        // The agent is paused: a manual run must not clear that state.
        if (before !== null) writeFileSync(`${ROOT}data/status.json`, before);
        if (r.status !== 0) notes.push(`the agent run exited with code ${r.status}`);
      }
      // ---- 4. the power price: the third paid call, same escrow rail, same wallet and signing ------------------------------
      if (!x402 && !noPay && !powerFile) x402 = await import("./x402.js");
      const tp = Date.now();
      let file = powerFile;
      let reused = !!powerFile;
      if (!file && x402) {
        x402.setRails({ escrow: true, exact: false });
        try {
          const out = await x402.run({ label: `power-${zone}-${start.replace(/:/g, "-")}`, minerId: pl.miner, intent: pl.intent, params });
          file = out.receipt_file ?? null; reused = !!out.skipped;
          if (!reused && out.paid) spentUnits += quote;
        } catch (e) { notes.push(`power call failed: ${msg(e)}`); }
      }
      powerMs = Date.now() - tp;
      if (file && x402) {
        const rec = x402.readReceipt(file); const b = rec.response ?? {};
        paid = { http_status: rec.http_status ?? null, value: typeof b.result?.lmp_usd_per_mwh === "number" ? b.result.lmp_usd_per_mwh : null, returned_zone: b.result?.node_or_zone ?? null, returned_interval_start: b.result?.interval_start ?? null, market: b.result?.market ?? null, currency: b.result?.currency ?? null, field_ok: b.field_status?.lmp_usd_per_mwh === "ok" };
        const er = rec.escrow_receipt ?? {};
        receipts.push({ role: "power", intent: pl.intent, miner_id: b.miner_id ?? null, miner_name: b.miner_name ?? null, receipt_hash: er.receipt_hash ?? null, epoch_id: er.epoch_id ?? null, signal_hash: b.signal_hash ?? null, price_paid_usd: rec.http_status === 200 ? (b.cost_usd ?? 0.01) : 0, receipt_file: file, billing_proof_url: billingUrl(er.epoch_id ?? null, er.receipt_hash ?? null), reused, accepted: null });
      } else if (file) {
        // --no-pay path cannot reach here; a cached receipt is read without loading the key
        const rec = JSON.parse(readFileSync(`${ROOT}data/receipts/${file}`, "utf8")); const b = rec.response ?? {}; const er = rec.escrow_receipt ?? {};
        paid = { http_status: rec.http_status ?? null, value: typeof b.result?.lmp_usd_per_mwh === "number" ? b.result.lmp_usd_per_mwh : null, returned_zone: b.result?.node_or_zone ?? null, returned_interval_start: b.result?.interval_start ?? null, market: b.result?.market ?? null, currency: b.result?.currency ?? null, field_ok: b.field_status?.lmp_usd_per_mwh === "ok" };
        receipts.push({ role: "power", intent: pl.intent, miner_id: b.miner_id ?? null, miner_name: b.miner_name ?? null, receipt_hash: er.receipt_hash ?? null, epoch_id: er.epoch_id ?? null, signal_hash: b.signal_hash ?? null, price_paid_usd: b.cost_usd ?? 0.01, receipt_file: file, billing_proof_url: billingUrl(er.epoch_id ?? null, er.receipt_hash ?? null), reused: true, accepted: null });
      }
      // ---- 5. this hour's tape: hashprice and BTC, and their receipts ----------------------------------------------------
      const dir = `${ROOT}data/market`;
      const cands = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".json")).sort().reverse() : [];
      for (const n of cands) { const t = readJson<MarketTape>(`data/market/${n}`); if (t && t.interval_start === hourIso && t.hashprice?.telegraph?.paid) { tape = t; break; } }
      if (!tape) { const t = readJson<MarketTape>("data/latest.json"); if (t && t.interval_start === hourIso) tape = t; }
      const addShared = (role: "hashprice" | "btc", c: TelegraphCall | null | undefined) => {
        if (!c) return;
        const was = role === "hashprice" ? bought.hashprice : bought.btc;
        receipts.push({ role, intent: c.intent, miner_id: c.miner_id ?? null, miner_name: c.miner_name ?? null, receipt_hash: c.receipt_hash ?? null, epoch_id: c.epoch_id ?? null, signal_hash: c.signal_hash ?? null, price_paid_usd: c.cost_usd ?? null, receipt_file: c.receipt_file ?? null, billing_proof_url: billingUrl(c.epoch_id ?? null, c.receipt_hash ?? null), reused: was, accepted: c.accepted });
        if (!was && c.paid) spentUnits += 10000n;
      };
      addShared("hashprice", tape?.hashprice.telegraph); addShared("btc", tape?.btc?.telegraph);
    }
  }

  // ---- 6. evaluate ------------------------------------------------------------------------------------------------------
  const ev = evaluatePower({ ...baseFacts, hashprice_sats_per_ph_day: tape?.hashprice.value_sats_per_ph_day ?? null, btc_usd: tape?.btc_usd ?? null, paid, budget_refusal: budgetRefusal });
  const order = { hashprice: 0, btc: 1, power: 2 } as const;
  receipts.sort((a, b) => order[a.role] - order[b.role]);
  const powerReceipt = receipts.find((r) => r.role === "power");
  const end = new Date(intervalEndMs(start)).toISOString().replace(".000Z", "Z");
  const trace = {
    schema: 1, kind: "power_decision", id: stampId, created_at: now.toISOString(),
    case: arg("case") ?? null,
    disclaimer: "Testnet. Manually triggered; the agent is paused. A recommendation only: no real energy was dispatched and nothing was curtailed or started.",
    decision: { action: ev.action, reason: ev.reason },
    site: { efficiency_j_per_th: efficiency, efficiency_label: effLabel, note: "Not a real site. Efficiency is an input; change it and the breakeven changes." },
    interval: {
      settlement_point: zone, start_utc: start, end_utc: end, market: "real-time (15-minute settlement point price)",
      ercot_operating_day: hit?.operating_day ?? null, ercot_interval_ending: hit?.interval_ending ?? null, page_zone_used: pageZone,
      mode: replay ? "replay of an already published interval (freshness check skipped)" : "live (freshness check applied)",
      age_minutes: ev.age_minutes, max_age_minutes: pl.max_age_minutes, stale: ev.stale,
    },
    inputs: {
      hashprice_sats_per_ph_day: tape?.hashprice.value_sats_per_ph_day ?? null, hashprice_source: tape?.hashprice.source ?? null, hashprice_label: tape?.hashprice.label ?? null,
      btc_usd: tape?.btc_usd ?? null, btc_source: tape?.btc?.source ?? null, hashprice_usd_per_ph_day: ev.hashprice_usd_per_ph_day, tape_interval: tape?.interval_start ?? null,
      formula: "breakeven $/MWh = hashprice ($/PH/day) / (0.024 x efficiency J/TH)",
    },
    power: {
      source: powerReceipt ? `Telegraph miner ${powerReceipt.miner_id} (${powerReceipt.miner_name})` : null, intent: pl.intent,
      price_paid_usd_per_mwh: paid?.value ?? null, used_usd_per_mwh: ev.power_used_usd_per_mwh, used_source: ev.power_source,
    },
    reference: {
      source: ref.source, page_last_updated: ref.page_last_updated, captured_at: ref.captured_at, value_usd_per_mwh: hit?.value ?? null,
      operating_day: hit?.operating_day ?? null, interval_ending: hit?.interval_ending ?? null,
      comparator: "exact match at the page's two-decimal precision", tolerance_usd_per_mwh: pl.rounding_tolerance_usd_per_mwh,
      deviation_abs_usd_per_mwh: ev.deviation_abs, deviation_rel: ev.deviation_rel, verdict: ev.verdict,
    },
    breakeven_usd_per_mwh: ev.breakeven_usd_per_mwh, headroom_usd_per_mwh: ev.headroom_usd_per_mwh,
    receipts,
    cost: { spent_this_run_usd: usd(spentUnits), decision_cost_usd: Number(receipts.reduce((a, r) => a + (r.price_paid_usd ?? 0), 0).toFixed(2)), note: "decision_cost counts every receipt the decision rests on; spent_this_run counts only what this run paid for, the rest was bought earlier and reused" },
    latency_ms: { total: Date.now() - t0, power_leg: powerMs },
    payment, guards, notes,
  };
  const out = (s: string) => console.log(s);
  out(`\nDECISION ${ev.action}: ${ev.reason}`);
  out(`  breakeven ${ev.breakeven_usd_per_mwh?.toFixed(2) ?? "n/a"} $/MWh at ${efficiency} J/TH; power used ${ev.power_used_usd_per_mwh ?? "n/a"} (${ev.power_source ?? "none"}); reference ${hit?.value ?? "n/a"}; verdict ${ev.verdict}`);
  out(`  receipts: ${receipts.map((r) => `${r.role} ${r.receipt_hash?.slice(0, 12) ?? "none"}${r.reused ? " (reused)" : ""}`).join(", ") || "none"}; spent this run $${usd(spentUnits).toFixed(2)}`);
  if (dry) { out("[dry run: nothing written]"); return; }
  mkdirSync(`${ROOT}data/decisions`, { recursive: true });
  writeFileSync(`${ROOT}data/decisions/${stampId}.json`, JSON.stringify(trace, null, 2) + "\n");
  const index = readJson<unknown[]>("data/decisions/index.json") ?? [];
  index.push({ id: stampId, file: `${stampId}.json`, created_at: trace.created_at, case: trace.case, settlement_point: zone, interval_start: start, action: ev.action, reason: ev.reason, power_used_usd_per_mwh: ev.power_used_usd_per_mwh, breakeven_usd_per_mwh: ev.breakeven_usd_per_mwh, verdict: ev.verdict, spent_this_run_usd: trace.cost.spent_this_run_usd, decision_cost_usd: trace.cost.decision_cost_usd, latency_ms_total: trace.latency_ms.total });
  writeFileSync(`${ROOT}data/decisions/index.json`, JSON.stringify(index, null, 2) + "\n");
  if (receipts.length) { try { await checkBilling(ROOT); } catch (e) { out(`billing check skipped: ${msg(e)}`); } }
  writeLedger(ROOT);
  out(`trace: data/decisions/${stampId}.json`);
}

main().catch((e) => { console.error(`ERROR: ${msg(e)}`); process.exitCode = 1; });
