// Power leg: breakeven power price, ERCOT interval handling, the check against ERCOT's own published price, and the
// RUN / CURTAIL / HOLD decision. Pure functions, no I/O, so every rule can be tested by hand.
import { usdPerPhDay } from "./decide.js";

/** 1 PH/s draws (efficiency J/TH x 1000 TH) = efficiency kW; over 24 h that is efficiency x 0.024 MWh. */
export const MWH_PER_PH_DAY_PER_J_TH = 0.024;

/**
 * An ASSUMED fleet efficiency, used only when the caller gives none. It is a round placeholder for a mid-range fleet, not
 * a measurement and not any real site. Every output that uses it says so.
 */
export const DEFAULT_FLEET_EFFICIENCY_J_PER_TH = 25;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Power price ($/MWh) at which a fleet of this efficiency earns exactly its electricity cost. Null for unusable inputs. */
export function breakevenUsdPerMwh(hashpriceUsdPerPhDay: number | null | undefined, efficiencyJPerTh: number | null | undefined): number | null {
  if (!finite(hashpriceUsdPerPhDay) || hashpriceUsdPerPhDay <= 0) return null;
  if (!finite(efficiencyJPerTh) || efficiencyJPerTh <= 0) return null;
  return hashpriceUsdPerPhDay / (MWH_PER_PH_DAY_PER_J_TH * efficiencyJPerTh);
}

// ---- ERCOT interval handling ----------------------------------------------------------------------------------------

export const ERCOT_INTERVAL_MINUTES = 15;
/** ERCOT's own page and API are on Central time. Determined, not assumed: docs/power-leg.md. */
export const ERCOT_ZONE = "America/Chicago";

/** Local clock reading of an instant in an IANA zone, as {day: YYYY-MM-DD, hhmm: "HHMM"}. */
export function localClock(ms: number, zone: string): { day: string; hhmm: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hhmm: `${p.hour}${p.minute}` };
}

/** UTC offset of a zone at an instant, in minutes (Central: -360 in standard time, -300 in daylight time). */
export function zoneOffsetMinutes(ms: number, zone: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/**
 * ERCOT labels a 15-minute interval by its END ("Interval Ending 2330", operating day 12/01/2026, Central time). The Telegraph
 * miner takes the interval START as a UTC datetime. 2026-12-01 "2330" Central standard time -> 2026-12-02T05:15:00Z.
 */
export function ercotIntervalStartUtc(operatingDay: string, intervalEnding: string, zone: string = ERCOT_ZONE): string {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(operatingDay), h = /^(\d{2})(\d{2})$/.exec(intervalEnding);
  if (!d || !h) throw new Error(`bad ERCOT interval: ${operatingDay} ${intervalEnding}`);
  const localAsUtc = Date.UTC(+d[1]!, +d[2]! - 1, +d[3]!, +h[1]!, +h[2]!); // 2400 rolls into the next day
  let utc = localAsUtc - zoneOffsetMinutes(localAsUtc, zone) * 60000;
  utc = localAsUtc - zoneOffsetMinutes(utc, zone) * 60000; // second pass settles the hour around a clock change
  return new Date(utc - ERCOT_INTERVAL_MINUTES * 60000).toISOString().replace(".000Z", "Z");
}

/** The instant an interval ends (start + 15 minutes), in ms. */
export const intervalEndMs = (startIso: string) => Date.parse(startIso) + ERCOT_INTERVAL_MINUTES * 60000;

/** Are two ISO instants the same moment (the node echoes `...:00.000Z` for what was asked as `...:00Z`)? */
export const sameInstant = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && Date.parse(a) === Date.parse(b) && Number.isFinite(Date.parse(a));

// ---- the reference: ERCOT's own published real-time settlement point price ---------------------------------------------

export interface ErcotReferenceRow { interval_ending: string; operating_day: string; values: Record<string, number>; }
export interface ErcotReference {
  source: string;
  /** Zone the page's clock is in. */
  page_zone: string;
  rows: ErcotReferenceRow[];
}

export interface ReferenceHit { value: number; operating_day: string; interval_ending: string; }

/**
 * The page's row for a settlement point and an interval (given as its UTC start). `pageZone` is the zone used to read the page's
 * clock; the default is the established one (Central). A different value reproduces a mis-reading of the page's time zone.
 */
export function referenceFor(ref: ErcotReference, zone: string, startIso: string, pageZone: string = ref.page_zone): ReferenceHit | null {
  const end = localClock(intervalEndMs(startIso), pageZone);
  // An interval ending at 00:00 belongs to the previous operating day as "2400".
  const [day, hhmm] = end.hhmm === "0000"
    ? [localClock(intervalEndMs(startIso) - 60000, pageZone).day, "2400"]
    : [end.day, end.hhmm];
  const row = ref.rows.find((r) => r.operating_day === day && r.interval_ending === hhmm);
  const v = row?.values[zone];
  return row && finite(v) ? { value: v, operating_day: row.operating_day, interval_ending: row.interval_ending } : null;
}

/** ERCOT prints two decimals, so two decimals is the precision of an exact match. */
export const ROUNDING_TOLERANCE_USD_PER_MWH = 0.005;

export function compareToReference(paid: number, reference: number, tol: number = ROUNDING_TOLERANCE_USD_PER_MWH): { match: boolean; abs_diff: number; rel_diff: number | null } {
  const abs = Math.abs(paid - reference);
  return { match: abs <= tol + 1e-9, abs_diff: Number(abs.toFixed(6)), rel_diff: Math.abs(reference) > 0.005 ? abs / Math.abs(reference) : null };
}

// ---- budget plan -------------------------------------------------------------------------------------------------------

export interface PurchasePlan { needed: number; cost_units: bigint; ok: boolean; reason: string | null; }

/** What a run must buy, and whether the caps allow it. Anything refused here spends nothing. */
export function planPurchases(a: { haveHashprice: boolean; haveBtc: boolean; havePower: boolean; quoteUnits: bigint; capUnits: bigint; maxCalls: number }): PurchasePlan {
  const needed = (a.haveHashprice ? 0 : 1) + (a.haveBtc ? 0 : 1) + (a.havePower ? 0 : 1);
  const cost = BigInt(needed) * a.quoteUnits;
  if (needed > 0 && a.quoteUnits > a.capUnits) return { needed, cost_units: cost, ok: false, reason: `budget cap: the quote of ${a.quoteUnits} uUSDC is above the per-payment cap of ${a.capUnits} uUSDC` };
  if (needed > a.maxCalls) return { needed, cost_units: cost, ok: false, reason: `budget cap: ${needed} paid calls needed, the per-run cap is ${a.maxCalls}` };
  return { needed, cost_units: cost, ok: true, reason: null };
}

// ---- the decision ------------------------------------------------------------------------------------------------------

export type PowerAction = "RUN" | "CURTAIL" | "HOLD";
export type PowerVerdict = "match" | "mismatch_reference_used" | "rejected_no_reference" | "no_paid_value" | "not_checked";

export interface PaidPower {
  http_status: number | null;
  value: number | null;
  returned_zone: string | null;
  returned_interval_start: string | null;
  market: string | null;
  currency: string | null;
  field_ok: boolean;
}

export interface PowerFacts {
  zone: string;
  interval_start: string;
  /** ISO time the decision is made. */
  now: string;
  /** A replay evaluates an interval that is already published and older than the freshness limit; recorded as such. */
  replay: boolean;
  max_age_min: number;
  hashprice_sats_per_ph_day: number | null;
  btc_usd: number | null;
  efficiency_j_per_th: number | null;
  paid: PaidPower | null;
  reference: number | null;
  /** Set when a cap refused the purchase before anything was paid. */
  budget_refusal: string | null;
  tolerance?: number;
}

export interface PowerEvaluation {
  action: PowerAction;
  reason: string;
  verdict: PowerVerdict;
  /** The $/MWh the decision used, and where it came from. Negative values are used as published. */
  power_used_usd_per_mwh: number | null;
  power_source: "telegraph" | "ercot_reference" | null;
  hashprice_usd_per_ph_day: number | null;
  breakeven_usd_per_mwh: number | null;
  /** breakeven minus power price: positive means room to run. */
  headroom_usd_per_mwh: number | null;
  deviation_abs: number | null;
  deviation_rel: number | null;
  age_minutes: number | null;
  stale: boolean;
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/** Why a paid answer is not the price that was asked for, or null when it is. */
export function paidAnswerProblem(f: Pick<PowerFacts, "zone" | "interval_start">, p: PaidPower): string | null {
  if (p.http_status !== 200) return `the call failed (HTTP ${p.http_status ?? "no status"})`;
  if (!p.field_ok) return "the miner did not mark the price field ok";
  if (!finite(p.value)) return "no numeric price in the answer";
  if (p.returned_zone !== f.zone) return `answered for ${p.returned_zone ?? "no settlement point"}, not ${f.zone}`;
  if (!sameInstant(p.returned_interval_start, f.interval_start)) return `answered for interval ${p.returned_interval_start ?? "none"}, not ${f.interval_start}`;
  if (p.currency !== "USD") return `currency ${p.currency ?? "missing"}, not USD`;
  if (p.market !== "real-time") return `market ${p.market ?? "missing"}, not real-time`;
  return null;
}

export function evaluatePower(f: PowerFacts): PowerEvaluation {
  const tol = f.tolerance ?? ROUNDING_TOLERANCE_USD_PER_MWH;
  const hp = finite(f.hashprice_sats_per_ph_day) && finite(f.btc_usd) && f.btc_usd > 0 && f.hashprice_sats_per_ph_day > 0 ? usdPerPhDay(f.hashprice_sats_per_ph_day, f.btc_usd) : null;
  const be = breakevenUsdPerMwh(hp, f.efficiency_j_per_th);
  const ageMin = (Date.parse(f.now) - intervalEndMs(f.interval_start)) / 60000;
  const stale = !f.replay && ageMin > f.max_age_min;
  const base: PowerEvaluation = { action: "HOLD", reason: "", verdict: "not_checked", power_used_usd_per_mwh: null, power_source: null, hashprice_usd_per_ph_day: hp, breakeven_usd_per_mwh: be, headroom_usd_per_mwh: null, deviation_abs: null, deviation_rel: null, age_minutes: Number.isFinite(ageMin) ? Number(ageMin.toFixed(1)) : null, stale };
  const hold = (reason: string, extra: Partial<PowerEvaluation> = {}): PowerEvaluation => ({ ...base, ...extra, action: "HOLD", reason });

  if (f.budget_refusal) return hold(f.budget_refusal);
  if (ageMin < 0) return hold(`the interval has not ended yet (it ends in ${fmt(-ageMin)} minutes): no published price`);
  if (stale) return hold(`power price is stale: interval ${f.interval_start} ended ${fmt(ageMin)} minutes ago, limit ${f.max_age_min}`);

  // Which price may the decision use?
  let price: number | null = null, source: PowerEvaluation["power_source"] = null, verdict: PowerVerdict = "not_checked", why = "";
  let dev: { abs: number; rel: number | null } | null = null;
  if (!f.paid) {
    verdict = "no_paid_value";
    return hold("power price missing: no paid answer for this interval", { verdict });
  }
  const problem = paidAnswerProblem(f, f.paid);
  if (problem && f.paid.http_status !== 200) return hold(`power price missing: ${problem}`, { verdict: "no_paid_value" });
  if (problem) {
    if (f.reference === null) return hold(`power price rejected (${problem}) and there is no ERCOT reference to fall back to`, { verdict: "rejected_no_reference" });
    price = f.reference; source = "ercot_reference"; verdict = "mismatch_reference_used"; why = `Telegraph answer rejected (${problem}); using ERCOT's published ${fmt(f.reference)}`;
  } else if (f.reference === null) {
    return hold("power price unverified: no ERCOT reference for this settlement point and interval", { verdict: "rejected_no_reference" });
  } else {
    const c = compareToReference(f.paid.value as number, f.reference, tol);
    dev = { abs: c.abs_diff, rel: c.rel_diff };
    if (c.match) { price = f.paid.value as number; source = "telegraph"; verdict = "match"; why = `Telegraph ${fmt(price)} equals ERCOT's published ${fmt(f.reference)} (limit ${tol})`; }
    else { price = f.reference; source = "ercot_reference"; verdict = "mismatch_reference_used"; why = `Telegraph ${fmt(f.paid.value as number)} differs from ERCOT's published ${fmt(f.reference)} by ${fmt(c.abs_diff)} $/MWh (limit ${tol}): rejected, using ERCOT's value`; }
  }
  const withPrice: Partial<PowerEvaluation> = { verdict, power_used_usd_per_mwh: price, power_source: source, deviation_abs: dev?.abs ?? null, deviation_rel: dev?.rel ?? null };
  if (hp === null) return hold(`hashprice or BTC price missing, so no breakeven: ${why}`, withPrice);
  if (be === null) return hold("fleet efficiency invalid, so no breakeven", withPrice);
  const headroom = be - (price as number);
  const action: PowerAction = headroom > 0 ? "RUN" : "CURTAIL";
  return { ...base, ...withPrice, action, reason: `${why}. Breakeven ${fmt(be)} $/MWh ${headroom > 0 ? "is above" : "is not above"} the power price ${fmt(price as number)}`, headroom_usd_per_mwh: Number(headroom.toFixed(6)) };
}
