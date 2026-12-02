// Pure tool logic. The server in index.ts only fetches the published JSON and calls these.
import { decide, selectPower, breakevenUsdPerMwh, type MarketTape, type Site } from "@hushrate/core";

export function summarizeMarket(t: MarketTape) {
  return {
    interval_start: t.interval_start,
    recorded_at: t.recorded_at,
    block_height: t.block_height,
    btc_usd: t.btc_usd,
    btc: {
      usd: t.btc_usd,
      // Tapes recorded before the paid BTC price existed carry the public mempool.space price only.
      source: t.btc ? t.btc.source : "public",
      label: t.btc ? t.btc.label : "public: mempool.space (tape predates the paid BTC price)",
      public_usd: t.btc ? t.btc.public_usd : t.btc_usd,
      telegraph_receipt_hash: t.btc?.telegraph?.receipt_hash ?? null,
      telegraph_tx_hash: t.btc?.telegraph?.tx_hash ?? null,
    },
    hashprice: {
      sats_per_ph_day: t.hashprice.value_sats_per_ph_day,
      source: t.hashprice.source,
      label: t.hashprice.label,
      public_144_block_sats_per_ph_day: t.hashprice.public_144?.hashprice_sats_per_ph_day ?? null,
      telegraph_receipt_hash: t.hashprice.telegraph?.receipt_hash ?? null,
      telegraph_tx_hash: t.hashprice.telegraph?.tx_hash ?? null,
    },
    power: t.power.map((p) => {
      const s = selectPower(p);
      return {
        node: p.node,
        used_usd_per_mwh: s.usd_per_mwh,
        basis: s.basis,
        source: s.source,
        real_time_usd_per_mwh: p.real_time_usd_per_mwh,
        day_ahead_usd_per_mwh: p.day_ahead_usd_per_mwh,
      };
    }),
    notes: t.notes,
    degraded: t.degraded ?? [],
  };
}

export interface DecideInput {
  node: string;
  power_mw: number;
  efficiency_j_per_th: number;
  power_adder_usd_per_mwh?: number;
  min_margin_usd_per_day?: number;
  name?: string;
}

export function decideFromTape(t: MarketTape, i: DecideInput) {
  const site: Site = {
    name: i.name ?? "site",
    node: i.node,
    power_mw: i.power_mw,
    efficiency_j_per_th: i.efficiency_j_per_th,
    power_adder_usd_per_mwh: i.power_adder_usd_per_mwh ?? 0,
    min_margin_usd_per_day: i.min_margin_usd_per_day ?? 0,
  };
  const p = t.power.find((x) => x.node === i.node);
  const s = p ? selectPower(p) : { usd_per_mwh: null, basis: null, source: "node not on the tape" };
  const d = decide(site, { power_usd_per_mwh: s.usd_per_mwh, hashprice_sats_per_ph_day: t.hashprice.value_sats_per_ph_day, btc_usd: t.btc_usd });
  return {
    interval_start: t.interval_start,
    decision: d.action,
    reasons: d.reasons,
    margin_usd_per_day: d.margin_usd_per_day ?? null,
    revenue_usd_per_day: d.revenue_usd_per_day ?? null,
    power_cost_usd_per_day: d.power_cost_usd_per_day ?? null,
    breakeven_power_usd_per_mwh: d.breakeven_power_usd_per_mwh ?? null,
    inputs: {
      power_usd_per_mwh: s.usd_per_mwh, power_basis: s.basis, power_source: s.source,
      hashprice_sats_per_ph_day: t.hashprice.value_sats_per_ph_day, hashprice_source: t.hashprice.source, btc_usd: t.btc_usd,
    },
    note: "Testnet-data decision aid. Hushrate holds when any input is missing and never guesses.",
  };
}

export function receiptsView<T extends { at: string }>(rows: T[], limit = 20): T[] {
  const n = Math.max(1, Math.min(200, Math.floor(limit)));
  return rows.slice(-n).reverse();
}

// ---- power leg ------------------------------------------------------------------------------------------------------------
export interface PowerTraceLike {
  id: string; created_at: string; case?: string | null; disclaimer: string;
  decision: { action: string; reason: string };
  site: { efficiency_j_per_th: number; efficiency_label: string };
  interval: Record<string, unknown>;
  inputs: Record<string, unknown> & { hashprice_usd_per_ph_day: number | null };
  power: { used_usd_per_mwh: number | null; used_source: string | null } & Record<string, unknown>;
  reference: Record<string, unknown>;
  breakeven_usd_per_mwh: number | null;
  receipts: { role: string; receipt_hash: string | null; epoch_id: number | null; billing_proof_url: string | null; reused: boolean }[];
  cost: Record<string, unknown>;
  guards: Record<string, unknown>;
}
export interface PowerIndexRow { id: string; file: string; case: string | null; }

/** The trace to show: the one asked for, else the newest ordinary run, else the newest of any kind. */
export function pickPowerTrace(rows: PowerIndexRow[], id?: string): PowerIndexRow | null {
  if (id) return rows.find((r) => r.id === id) ?? null;
  return [...rows].reverse().find((r) => (r.case ?? "").startsWith("run-")) ?? rows[rows.length - 1] ?? null;
}

/**
 * A recorded decision, with its receipts and billing-proof links. Pass an efficiency to re-run the breakeven for another fleet on
 * the same recorded prices (the receipts stay those of the original run). This server holds no key and pays nothing.
 */
export function powerDecisionView(t: PowerTraceLike, efficiencyJPerTh?: number) {
  let action = t.decision.action, reason = t.decision.reason;
  let breakeven = t.breakeven_usd_per_mwh;
  const recomputed = efficiencyJPerTh !== undefined && efficiencyJPerTh !== t.site.efficiency_j_per_th;
  if (recomputed) {
    breakeven = breakevenUsdPerMwh(t.inputs.hashprice_usd_per_ph_day, efficiencyJPerTh);
    const price = t.power.used_usd_per_mwh;
    if (t.decision.action !== "HOLD" && breakeven !== null && price !== null) {
      action = breakeven > price ? "RUN" : "CURTAIL";
      reason = `Recomputed for ${efficiencyJPerTh} J/TH on the recorded prices: breakeven ${breakeven.toFixed(2)} $/MWh against a power price of ${price}`;
    }
  }
  return {
    id: t.id, recorded_at: t.created_at, case: t.case ?? null,
    decision: action, reason, recomputed_for_efficiency: recomputed ? efficiencyJPerTh : null,
    efficiency_j_per_th: recomputed ? efficiencyJPerTh : t.site.efficiency_j_per_th,
    efficiency_label: recomputed ? "given by the caller (a user input, not a measured site)" : t.site.efficiency_label,
    breakeven_usd_per_mwh: breakeven, power_used_usd_per_mwh: t.power.used_usd_per_mwh, power_source: t.power.used_source,
    interval: t.interval, reference: t.reference, inputs: t.inputs, power: t.power,
    receipts: t.receipts.map((r) => ({ role: r.role, receipt_hash: r.receipt_hash, epoch_id: r.epoch_id, billing_proof_url: r.billing_proof_url, bought_by_this_run: !r.reused })),
    cost: t.cost,
    caps: { max_amount_per_payment_usd: Number(t.guards.max_amount_per_payment_units ?? 30000) / 1e6, max_paid_calls_per_run: t.guards.max_paid_calls_per_run ?? 3, applies_to: "the run that recorded this decision. This MCP server holds no key and makes no payment." },
    note: `${t.disclaimer} Billing proofs return 404 until the escrow epoch is recorded (about an hour on the testnet).`,
  };
}
