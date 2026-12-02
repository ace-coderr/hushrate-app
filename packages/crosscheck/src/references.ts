// References: the truth an answer is checked against. Builtins are only those Hushrate already implements and tests.
import { blockHashprice, fetchBlocks, fetchBtcUsd, fetchTipHeight } from "@hushrate/core";
import { jsonPath } from "./logic.js";

export type ReferenceInput =
  | { type: "builtin"; id: string }
  | { type: "value"; value: number; source: string; asOf: string }
  | { type: "url"; url: string; jsonPath: string };

export type RefResult = { ok: true; value: number; source: string; asOf: string } | { ok: false; reason: string; source?: string };

export interface Builtin {
  id: string; intent: string; compares: string; defaultTolerance: { pct: number };
  /** Resolved against the node's live miner list by slug, never by a hardcoded id. */
  minerSlug: string; defaultParams: (f: typeof fetch) => Promise<Record<string, unknown>>;
  answerPath: string;
  fetchReference: (params: Record<string, unknown>, f: typeof fetch, now: () => number) => Promise<RefResult>;
}

export const BUILTINS: Builtin[] = [
  {
    id: "btc_usd_mempool", intent: "CRYPTO_PRICE_USD", minerSlug: "finwire-crypto-price", answerPath: "price_usd",
    compares: "the bought BTC/USD price against the live mempool.space price (https://mempool.space/api/v1/prices), tolerance 0.5% by default",
    defaultTolerance: { pct: 0.005 }, defaultParams: async () => ({ symbol: "BTC" }),
    async fetchReference(_p, f, now) {
      try { const v = await fetchBtcUsd(f); return { ok: true, value: v, source: "mempool.space /api/v1/prices USD", asOf: new Date(now()).toISOString() }; }
      catch (e) { return { ok: false, reason: `mempool.space BTC/USD unavailable: ${(e as Error).message}`, source: "mempool.space" }; }
    },
  },
  {
    id: "hashprice_block_mempool", intent: "MINING_HASHPRICE_VERIFY_GENERAL", minerSlug: "zk-hashprice", answerPath: "hashprice_sats_per_ph_day",
    compares: "the bought hashprice (sats per PH/s per day) against the public hashprice of the SAME block, recomputed from its reward and difficulty on mempool.space, tolerance 1% by default",
    defaultTolerance: { pct: 0.01 }, defaultParams: async (f) => ({ block_height: await fetchTipHeight(f) }),
    async fetchReference(p, f, now) {
      const h = Number(p.block_height);
      if (!Number.isInteger(h) || h <= 0) return { ok: false, reason: "params.block_height must be a positive integer for this reference" };
      try {
        const [b] = await fetchBlocks(h, 1, f);
        if (!b || b.height !== h) return { ok: false, reason: `mempool.space did not return block ${h}` };
        return { ok: true, value: blockHashprice(b.reward_sats, b.difficulty), source: `mempool.space block ${h} (reward incl. fees at its own difficulty)`, asOf: new Date(now()).toISOString() };
      } catch (e) { return { ok: false, reason: `mempool.space block ${h} unavailable: ${(e as Error).message}`, source: "mempool.space" }; }
    },
  },
];

export const builtinById = (id: string) => BUILTINS.find((b) => b.id === id) ?? null;

/** Resolve a non-builtin reference. A value is held if it is old (or its time is unreadable); a url is fetched now. Fails closed. */
export async function resolveReference(ref: ReferenceInput, f: typeof fetch, now: () => number, maxAgeMin: number, params?: Record<string, unknown>): Promise<RefResult> {
  if (ref.type === "builtin") {
    const b = builtinById(ref.id);
    return b ? b.fetchReference(params ?? {}, f, now) : { ok: false, reason: `unknown builtin reference "${ref.id}"` };
  }
  if (ref.type === "value") {
    if (!Number.isFinite(ref.value)) return { ok: false, reason: "reference value is not a number", source: ref.source };
    if (!ref.source?.trim()) return { ok: false, reason: "reference value has no source label" };
    const t = Date.parse(ref.asOf);
    if (!Number.isFinite(t)) return { ok: false, reason: "reference asOf is not a readable time", source: ref.source };
    const ageMin = (now() - t) / 60000;
    if (ageMin > maxAgeMin) return { ok: false, reason: `reference is stale: asOf ${ref.asOf} is ${ageMin.toFixed(1)} minutes old, limit ${maxAgeMin}`, source: ref.source };
    if (ageMin < -5) return { ok: false, reason: `reference asOf ${ref.asOf} is in the future`, source: ref.source };
    return { ok: true, value: ref.value, source: ref.source, asOf: ref.asOf };
  }
  try {
    const r = await f(ref.url, { signal: AbortSignal.timeout(20000), headers: { accept: "application/json" } });
    if (!r.ok) return { ok: false, reason: `reference url returned HTTP ${r.status}`, source: ref.url };
    const v = jsonPath(await r.json(), ref.jsonPath);
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    if (typeof n !== "number" || !Number.isFinite(n)) return { ok: false, reason: `no number at ${ref.jsonPath} in the reference url's JSON`, source: ref.url };
    return { ok: true, value: n, source: `${ref.url} at ${ref.jsonPath}`, asOf: new Date(now()).toISOString() };
  } catch (e) { return { ok: false, reason: `reference url unreachable: ${(e as Error).message}`, source: ref.url }; }
}
