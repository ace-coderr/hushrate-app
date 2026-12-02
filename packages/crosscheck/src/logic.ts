// Pure rules: tolerance, verdict, JSON path, hour key, redaction. No I/O.

export interface Tolerance { pct?: number; abs?: number; }
export type Verdict = "accepted" | "rejected" | "held";

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Hard per-call ceiling in USD (3 cents) unless the user raised it through the environment. */
export const DEFAULT_HARD_CAP_USD = 0.03;

export function validTolerance(t: Tolerance | undefined): string | null {
  if (!t || (t.pct === undefined && t.abs === undefined)) return "no tolerance given (pct or abs)";
  if (t.pct !== undefined && !(finite(t.pct) && t.pct >= 0)) return "tolerance.pct must be a number of 0 or more (0.005 means 0.5%)";
  if (t.abs !== undefined && !(finite(t.abs) && t.abs >= 0)) return "tolerance.abs must be a number of 0 or more";
  return null;
}

/**
 * Compare an answer with its reference. Within tolerance when the absolute difference is at most `abs`, OR the relative
 * difference (to the reference) is at most `pct`. Either given tolerance may pass; a missing one cannot.
 */
export function compare(answer: number, reference: number, tol: Tolerance): { within: boolean; abs: number; rel: number | null } {
  const abs = Math.abs(answer - reference);
  const rel = reference !== 0 ? abs / Math.abs(reference) : null;
  const okAbs = tol.abs !== undefined && abs <= tol.abs + 1e-12;
  const okPct = tol.pct !== undefined && rel !== null && rel <= tol.pct + 1e-12;
  return { within: okAbs || okPct, abs, rel };
}

/** `a.b[0].c` style path into a JSON value. Undefined when any step is missing. */
export function jsonPath(root: unknown, path: string): unknown {
  let cur: any = root;
  for (const part of path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean)) {
    if (cur === null || typeof cur !== "object" || !(part in cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/** The one numeric field of an answer when there is exactly one; null when none or several (then answerPath is needed). */
export function soleNumber(result: unknown): { key: string; value: number } | null {
  if (!result || typeof result !== "object") return null;
  const nums = Object.entries(result as Record<string, unknown>).filter(([, v]) => finite(v));
  return nums.length === 1 ? { key: nums[0]![0], value: nums[0]![1] as number } : null;
}

export const hourOf = (ms: number) => new Date(Math.floor(ms / 3600000) * 3600000).toISOString().replace(".000Z", "Z");

/** The same-hour cache key: the same request in the same UTC hour is the same shared fact. */
export const cacheKey = (node: string, miner: string | null, intent: string, params: unknown, ms: number) =>
  JSON.stringify([node, miner, intent, params ?? null, hourOf(ms)]);

export const usdToUnits = (usd: number) => BigInt(Math.round(usd * 1e6));
export const unitsToUsd = (u: bigint | number) => Number(u) / 1e6;

/** Remove every secret from any text. Applied to everything the tool returns or logs. */
export function redactor(secrets: (string | undefined)[]): (s: string) => string {
  const bare = secrets.filter((s): s is string => !!s && s.length >= 8).flatMap((s) => [s, s.replace(/^0x/i, "")]);
  return (s) => bare.reduce((acc, k) => acc.split(k).join("[redacted]"), s);
}
