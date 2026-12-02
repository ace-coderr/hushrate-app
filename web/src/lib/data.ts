import { useEffect, useState } from "react";
import type { MarketTape, HistoryEntry, FrontierCheck } from "@hushrate/core";

export const BASE: string = import.meta.env.BASE_URL;

export interface Status {
  state: "ok" | "degraded" | "paused" | "error";
  degraded?: string[];
  /** Set on this read-only snapshot: no automation runs the agent. */
  agent_paused?: { message: string; last_run: string; automation: string; manual_runs?: { note: string; count: number; last_at: string } } | null;
  /** Power leg facts, written by hand-run decisions (docs/power-leg.md). */
  power_leg?: { network: string; mode: string; cost_per_decision_usd: { all_three_bought: number; shared_receipts_reused: number }; latency_p50_ms: { decision_command: number; power_call_node: number }; limits: string; dispatched: string; runs: number };
  updated_at: string;
  last_success_at?: string | null;
  reason?: string;
  usdc_balance?: string | null;
  /** The asset the balance is in and the agent is allowed to pay with. Absent on status files from before 2026-11-17. */
  /** The asset the node's 402 asked for this run (null when it could not be read or nothing needed buying). */
  payment_asset?: string | null;
  payment_network?: string;
  /** The allow-list: the only assets Hushrate pays. */
  allowed_assets?: string[];
  /** The balance of each allowed asset. */
  balances?: { asset: string; symbol: string; role: string; balance: string }[];
  /** The rail chosen for the last run: escrow, exact (settlement) or public (nothing bought). Absent before 2026-11-18. */
  rail?: "escrow" | "exact" | "public" | null;
  rail_reason?: string | null;
  /** The wallet's escrow balance on the Telegraph node, in USDC, as read by the agent. */
  escrow?: { diamond: string; token: string; read_at: string; available_usdc: string | null; deposited_usdc?: string; balance_usdc?: string; unbilled_usdc?: string; error?: string } | null;
  unfunded?: boolean;
  unfunded_asset?: string | null;
  last_tape?: string;
  paid_calls_last_run?: number;
  cost_usd_last_run?: number;
  hashprice_source?: string;
}

export interface LedgerRow {
  file: string; at: string; label: string; intent: string;
  miner_requested: string | null; miner_id: string | null; miner_name: string | null;
  http_status: number | null; billed_usd: number; paid_usd: number;
  receipt_hash: string | null; tx_hash: string | null; payer: string | null; amount_uusdc: string | null;
  signal_hash: string | null; outcome: string;
  /** Absent on a ledger file written before 2026-11-17: those rows are the previous asset. */
  asset?: string; network?: string;
  /** Absent on a ledger file written before 2026-11-18: those rows were paid by settlement (exact). */
  rail?: "escrow" | "exact";
  epoch_id?: number | null;
  billing_verified?: boolean | null;
  billing_status?: string | null;
  billing_checked_at?: string | null;
}

/** One on-chain funding of the escrow (data/deposits.json): public hashes only. */
export interface Deposit {
  at: string; network: string; wallet: string; token: string; diamond: string;
  amount_uusdc: string; amount_usdc: string; approve_tx: string | null; deposit_tx: string; deposit_block: number;
}

export interface Ticker {
  last_trigger?: string;
  last_trigger_at?: string;
  last_ticker_at?: string;
  last_schedule_at?: string;
  last_manual_at?: string;
}

export interface Loaded<T> { data: T | null; error: string | null; loading: boolean; }

const cache = new Map<string, Promise<unknown>>();
function load<T>(path: string): Promise<T> {
  let p = cache.get(path) as Promise<T> | undefined;
  if (!p) {
    p = fetch(`${BASE}${path}`, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      return r.json() as Promise<T>;
    });
    cache.set(path, p);
    p.catch(() => cache.delete(path));
  }
  return p;
}

export function useJson<T>(path: string): Loaded<T> {
  const [s, set] = useState<Loaded<T>>({ data: null, error: null, loading: true });
  useEffect(() => {
    let live = true;
    load<T>(path).then((d) => live && set({ data: d, error: null, loading: false }), (e) => live && set({ data: null, error: String(e.message ?? e), loading: false }));
    return () => { live = false; };
  }, [path]);
  return s;
}

export const useLatest = () => useJson<MarketTape>("data/latest.json");
export const useHistory = () => useJson<HistoryEntry[]>("data/history.json");
export const useStatus = () => useJson<Status>("data/status.json");
export const useTicker = () => useJson<Ticker>("data/ticker.json");
export const useLedger = () => useJson<LedgerRow[]>("data/ledger.json");
export const useDeposits = () => useJson<Deposit[]>("data/deposits.json");
export const useFrontier = () => useJson<FrontierCheck>("data/frontier-check.json");

/** data/mainnet-dryrun.json: the last mainnet dry run (public, no keys). */
export interface DryRun {
  schema: number; kind: string; generated_at: string; network: string; testnet: boolean | null; caip2: string | null;
  status: "not_configured" | "unreachable" | "refused" | "ok"; summary: string; signing: string;
  checks: { name: string; ok: boolean; detail: string }[];
  would_pay: { intent: string; miner: string; rail: string; network: string; amount_uusdc: string | null }[];
  planned_cost_per_run_uusdc: string | null;
}
export const useDryRun = () => useJson<DryRun>("data/mainnet-dryrun.json");

// ---- power leg (data/decisions) ----------------------------------------------------------------------------------------
export interface PowerReceipt {
  role: "hashprice" | "btc" | "power"; intent: string; miner_id: string | null; miner_name: string | null;
  receipt_hash: string | null; epoch_id: number | null; signal_hash: string | null; price_paid_usd: number | null;
  receipt_file: string | null; billing_proof_url: string | null; reused: boolean; accepted: boolean | null;
}
export interface PowerIndexRow {
  id: string; file: string; created_at: string; case: string | null; settlement_point: string; interval_start: string;
  action: "RUN" | "CURTAIL" | "HOLD"; reason: string; power_used_usd_per_mwh: number | null; breakeven_usd_per_mwh: number | null; verdict: string;
  spent_this_run_usd: number; decision_cost_usd: number; latency_ms_total: number;
}
export interface PowerTrace {
  id: string; created_at: string; case: string | null; disclaimer: string;
  decision: { action: "RUN" | "CURTAIL" | "HOLD"; reason: string };
  site: { efficiency_j_per_th: number; efficiency_label: string; note: string };
  interval: { settlement_point: string; start_utc: string; end_utc: string; market: string; ercot_operating_day: string | null; ercot_interval_ending: string | null; page_zone_used: string; mode: string; age_minutes: number | null; max_age_minutes: number; stale: boolean };
  inputs: { hashprice_sats_per_ph_day: number | null; hashprice_source: string | null; btc_usd: number | null; btc_source: string | null; hashprice_usd_per_ph_day: number | null; tape_interval: string | null; formula: string };
  power: { source: string | null; intent: string; price_paid_usd_per_mwh: number | null; used_usd_per_mwh: number | null; used_source: "telegraph" | "ercot_reference" | null };
  reference: { source: string; page_last_updated: string; captured_at: string; value_usd_per_mwh: number | null; operating_day: string | null; interval_ending: string | null; comparator: string; tolerance_usd_per_mwh: number; deviation_abs_usd_per_mwh: number | null; deviation_rel: number | null; verdict: string };
  breakeven_usd_per_mwh: number | null; headroom_usd_per_mwh: number | null;
  receipts: PowerReceipt[];
  cost: { spent_this_run_usd: number; decision_cost_usd: number; note: string };
  latency_ms: { total: number; power_leg: number | null };
  payment: { network: string; escrow_token: string | null; escrow_diamond_pinned: string | null; rail: string | null; pay_to_from_402?: string; price_uusdc_from_402?: string };
  guards: Record<string, unknown>;
  notes: string[];
}
export const usePowerIndex = () => useJson<PowerIndexRow[]>("data/decisions/index.json");
export const usePowerTrace = (file: string | null) => useJson<PowerTrace>(file ? `data/decisions/${file}` : "data/decisions/none.json");
