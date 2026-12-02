// crosscheck_buy: buy one Telegraph answer through the escrow rail, check it against a named truth source, return a verdict.
// Reuses the escrow rules of @hushrate/core (terms checked against pins, message template, receipt matching). Fails closed:
// anything unclear is "held", never "accepted".
import { buildEscrowRequest, checkEscrowOffer, decodeEscrowReceipt, encodeEscrowPayment, escrowReceiptMatches, type EscrowOption } from "@hushrate/core";
import { cacheKey, compare, DEFAULT_HARD_CAP_USD, jsonPath, soleNumber, unitsToUsd, usdToUnits, validTolerance, type Tolerance, type Verdict } from "./logic.js";
import { builtinById, resolveReference, type ReferenceInput } from "./references.js";

export const DEFAULT_NODE = "https://devnode.telegraphprotocol.com";
/** Testnet pins (Ethereum Sepolia, Telegraph's escrow Diamond). The 402 must name exactly these or nothing is signed. */
export const DEFAULT_NETWORK = "eip155:11155111";
export const DEFAULT_DIAMOND = "0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b";

export type Env = Record<string, string | undefined>;
export interface Signer { address: string; signMessage(message: string): Promise<string>; }
export interface Purchase { answer: number | null; result: unknown; receiptHash: string; epoch: number; costUsd: number; minerId: string | null; at: string; chain: string; escrowContract: string; }
export interface Cache { get(key: string): Purchase | undefined; set(key: string, p: Purchase): void; }
export interface Deps {
  fetch: typeof fetch; now: () => number; env: Env; signer: Signer | null; cache: Cache;
  session: { spentUnits: bigint }; uuid: () => string; redact: (s: string) => string;
}

export interface BuyInput {
  intent: string; params?: Record<string, unknown>; minerId?: string; reference: ReferenceInput;
  tolerance?: Tolerance; maxUsd: number; dryRun?: boolean; answerPath?: string;
}

export interface BuyResult {
  answer: number | null; referenceValue: number | null; referenceSource: string | null; deviation: { abs: number; rel: number | null } | null;
  verdict: Verdict; usedValue: number | null; receiptHash: string | null; epoch: number | null; billingProofUrl: string | null;
  costUsd: number; latencyMs: number; chain: string | null; escrowContract: string | null;
  reason: string; dryRun: boolean; cached: boolean; minerId: string | null; intent: string;
  quote: { priceUsd: number; priceUuUsdc: string; payTo: string } | null;
  referenceAsOf: string | null; toleranceUsed: Tolerance | null; notes: string[];
}

const hardCapUsd = (env: Env) => { const n = Number(env.CROSSCHECK_ALLOW_ABOVE_USD); return Number.isFinite(n) && n > DEFAULT_HARD_CAP_USD ? n : DEFAULT_HARD_CAP_USD; };
const sessionCapUsd = (env: Env) => { const n = Number(env.CROSSCHECK_SESSION_CAP_USD ?? "0.10"); return Number.isFinite(n) && n >= 0 ? n : 0.10; };
const maxRefAgeMin = (env: Env) => { const n = Number(env.CROSSCHECK_MAX_REF_AGE_MIN ?? "60"); return Number.isFinite(n) && n > 0 ? n : 60; };
export const nodeOf = (env: Env) => (env.CROSSCHECK_NODE ?? DEFAULT_NODE).replace(/\/$/, "");
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function buy(input: BuyInput, d: Deps): Promise<BuyResult> {
  const t0 = d.now();
  const node = nodeOf(d.env);
  const notes: string[] = [];
  const base: BuyResult = {
    answer: null, referenceValue: null, referenceSource: null, deviation: null, verdict: "held", usedValue: null, receiptHash: null, epoch: null,
    billingProofUrl: null, costUsd: 0, latencyMs: 0, chain: null, escrowContract: null, reason: "", dryRun: !!input.dryRun, cached: false, minerId: null,
    intent: input.intent, quote: null, referenceAsOf: null, toleranceUsed: null, notes,
  };
  const done = (p: Partial<BuyResult>): BuyResult => ({ ...base, ...p, latencyMs: d.now() - t0, notes });
  const held = (reason: string, p: Partial<BuyResult> = {}) => done({ ...p, verdict: "held", reason });
  try {
    // ---- inputs, caps ---------------------------------------------------------------------------------------------------
    const builtin = input.reference.type === "builtin" ? builtinById(input.reference.id) : null;
    if (input.reference.type === "builtin" && !builtin) return held(`unknown builtin reference "${input.reference.id}" (see crosscheck_references)`);
    if (builtin && builtin.intent !== input.intent) return held(`builtin ${builtin.id} compares ${builtin.intent}, not ${input.intent}`);
    const tol: Tolerance | undefined = input.tolerance ?? (builtin ? builtin.defaultTolerance : undefined);
    const tolErr = validTolerance(tol);
    if (tolErr) return held(tolErr);
    base.toleranceUsed = tol!;
    if (!(Number.isFinite(input.maxUsd) && input.maxUsd > 0)) return held("maxUsd must be a number above 0");
    const hard = hardCapUsd(d.env);
    const capUsd = Math.min(input.maxUsd, hard);
    if (input.maxUsd > hard) notes.push(`maxUsd ${input.maxUsd} is above the hard per-call cap ${hard}; the cap was applied`);
    const capUnits = usdToUnits(capUsd);

    let params = input.params;
    if (builtin && !params) { try { params = await builtin.defaultParams(d.fetch); } catch (e) { return held(`could not fill default params: ${msg(e)}`); } }

    // ---- resolve the intent and miner from the live node (ids are never hardcoded) ------------------------------------------
    const il = await d.fetch(`${node}/engine/v1/intents`, { signal: AbortSignal.timeout(30000) });
    if (!il.ok) return held(`the node's intent list returned HTTP ${il.status}`);
    const intents = (await il.json() as { intents?: { intent_name: string; lifecycle_state?: string }[] }).intents ?? [];
    const found = intents.find((i) => i.intent_name === input.intent);
    if (!found) return held(`intent ${input.intent} is not in the node's live intent list`);
    if (found.lifecycle_state && found.lifecycle_state !== "active") return held(`intent ${input.intent} is ${found.lifecycle_state}, not active`);
    let miner: string | null = input.minerId ?? null;
    if (!miner && builtin) {
      const ml = await d.fetch(`${node}/engine/v1/intents/${encodeURIComponent(input.intent)}/miners`, { signal: AbortSignal.timeout(30000) });
      const miners = ml.ok ? ((await ml.json()) as { miners?: { id: string; slug: string }[] }).miners ?? [] : [];
      miner = miners.find((m) => m.slug === builtin.minerSlug)?.id ?? null;
      if (!miner) return held(`miner "${builtin.minerSlug}" is not listed for ${input.intent} on the live node`);
      notes.push(`miner ${miner} resolved from the live list by slug ${builtin.minerSlug}`);
    }
    base.minerId = miner;
    if (!miner) notes.push("no minerId given: the node routes the request");

    // ---- the free 402 quote: price, payee, chain ---------------------------------------------------------------------------
    const url = `${node}/engine/v1/ask${miner ? `/${encodeURIComponent(miner)}` : ""}`;
    const resource = `/v1/ask${miner ? `/${encodeURIComponent(miner)}` : ""}`;
    const reqBody = JSON.stringify({ intent: input.intent, ...(params ? { params } : {}) });
    const pre = await d.fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: reqBody, signal: AbortSignal.timeout(30000) });
    if (pre.status !== 402) { let m = ""; try { const j = await pre.json() as Record<string, unknown>; m = String(j.message ?? j.error ?? ""); } catch { /* none */ } return held(`the node answered HTTP ${pre.status} to the unpaid request, not a 402 quote${m ? `: ${m.slice(0, 200)}` : ""}`); }
    let accepts: EscrowOption[] = [];
    try { const h = pre.headers.get("payment-required"); accepts = JSON.parse(h ? Buffer.from(h, "base64").toString("utf8") : await pre.text()).accepts ?? []; } catch { /* unreadable */ }
    const pin = { network: d.env.CROSSCHECK_NETWORK ?? DEFAULT_NETWORK, diamond: d.env.CROSSCHECK_ESCROW_DIAMOND ?? DEFAULT_DIAMOND };
    const raw = accepts.find((a) => a.scheme === "escrow");
    const offer = checkEscrowOffer(accepts, pin, capUnits, resource);
    base.chain = raw?.network ?? null; base.escrowContract = raw?.payTo ?? null;
    if (offer.state === "absent") return held("the node offers no escrow payment for this request");
    if (offer.state === "refused") return held(`${offer.reason}. Nothing was signed or paid.`, raw?.amount ? { quote: { priceUsd: unitsToUsd(BigInt(raw.amount)), priceUuUsdc: raw.amount, payTo: raw.payTo ?? "" } } : {});
    const quote = { priceUsd: unitsToUsd(offer.amount), priceUuUsdc: offer.amount.toString(), payTo: offer.to };
    base.chain = pin.network; base.escrowContract = offer.to; base.quote = quote;

    if (input.dryRun) return held(`dry run: the node would charge ${quote.priceUsd} USDC on ${pin.network} to ${offer.to}. Nothing was signed, paid or compared.`, { dryRun: true });

    // ---- the reference, BEFORE paying: a missing or stale one means no purchase at all --------------------------------------
    const ref = await resolveReference(input.reference, d.fetch, d.now, maxRefAgeMin(d.env), params);
    if (!ref.ok) return held(`${ref.reason}. Nothing was bought.`, { referenceSource: ref.source ?? null });
    base.referenceValue = ref.value; base.referenceSource = ref.source; base.referenceAsOf = ref.asOf;

    // ---- same-hour cache, else guards and the purchase ------------------------------------------------------------------------
    const key = cacheKey(node, miner, input.intent, params, d.now());
    let p = d.cache.get(key);
    if (p) { base.cached = true; notes.push("same-hour cache: this exact request was already paid for this UTC hour, so nothing was paid again"); }
    else {
      if (!d.signer) return held("no wallet configured: set CROSSCHECK_PRIVATE_KEY and CROSSCHECK_WALLET (a dry run needs neither). Nothing was paid.");
      const want = d.env.CROSSCHECK_WALLET;
      if (!want) return held("CROSSCHECK_WALLET is not set: paid calls need the expected wallet address. Nothing was paid.");
      if (want.toLowerCase() !== d.signer.address.toLowerCase()) return held(`the configured key controls ${d.signer.address}, not the expected wallet ${want}. Refusing to pay.`);
      const sessionCap = usdToUnits(sessionCapUsd(d.env));
      if (d.session.spentUnits + offer.amount > sessionCap) return held(`session cap: ${unitsToUsd(d.session.spentUnits)} already spent and this call costs ${quote.priceUsd}; the session cap is ${unitsToUsd(sessionCap)} USD`);
      const { message, authorization } = buildEscrowRequest(offer, d.signer.address, d.uuid(), Math.floor(d.now() / 1000));
      const signature = await d.signer.signMessage(message);
      const r = await d.fetch(url, { method: "POST", signal: AbortSignal.timeout(60000), headers: { "Content-Type": "application/json", "X-PAYMENT": encodeEscrowPayment(pin.network, signature, authorization) }, body: reqBody });
      const text = await r.text();
      let body: any; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 200) }; }
      if (r.status === 402) return held(`the node refused the escrow payment (unbilled): ${String(body.reason ?? body.error ?? "no reason").slice(0, 200)}`);
      if (r.status < 200 || r.status >= 300) return held(`the call failed after payment was authorised (HTTP ${r.status}); the node credits failed calls back to escrow. ${String(body.message ?? body.error ?? "").slice(0, 160)}`);
      const receipt = decodeEscrowReceipt(r.headers.get("x-payment-response"));
      if (!escrowReceiptMatches(receipt, d.signer.address, offer.amount)) return held("the answer came back but its escrow receipt is missing or does not match this payment, so it is not trusted; check the wallet's escrow ledger", { costUsd: 0 });
      d.session.spentUnits += offer.amount;
      const path = input.answerPath ?? builtin?.answerPath;
      const val = path ? jsonPath(body.result, path) : soleNumber(body.result)?.value;
      const field = (path ?? soleNumber(body.result)?.key ?? "").split(".").pop() as string;
      const answer = typeof val === "number" && Number.isFinite(val) ? val : null;
      const fieldOk = !body.field_status || !field || body.field_status[field] === undefined || body.field_status[field] === "ok";
      p = { answer, result: body.result ?? null, receiptHash: receipt!.receipt_hash!, epoch: receipt!.epoch_id as number, costUsd: typeof body.cost_usd === "number" ? body.cost_usd : quote.priceUsd, minerId: String(body.miner_id ?? miner ?? ""), at: new Date(d.now()).toISOString(), chain: pin.network, escrowContract: offer.to };
      if (!fieldOk) notes.push(`the miner marked ${field} as ${body.field_status[field]}`);
      d.cache.set(key, p); // a paid, receipted fact is never bought twice in the hour, whatever the verdict
    }

    // ---- verdict --------------------------------------------------------------------------------------------------------------
    const proof = p.epoch != null ? `${node}/v1/blocks/${p.epoch}/deliveries/${p.receiptHash}` : null;
    const paid = { receiptHash: p.receiptHash, epoch: p.epoch, billingProofUrl: proof, costUsd: base.cached ? 0 : p.costUsd, answer: p.answer, chain: p.chain, escrowContract: p.escrowContract };
    if (p.answer === null) return held("the paid answer has no usable number (pass answerPath if the answer has several fields)", paid);
    if (builtin?.id === "hashprice_block_mempool" && jsonPath(p.result, "block_height") !== params?.block_height) {
      return done({ ...paid, verdict: "rejected", usedValue: ref.value, reason: `the miner answered for block ${String(jsonPath(p.result, "block_height"))}, not the requested ${String(params?.block_height)}: rejected, the public value is used` });
    }
    const c = compare(p.answer, ref.value, tol!);
    const dev = { abs: c.abs, rel: c.rel };
    const tolText = [tol!.pct !== undefined ? `${tol!.pct * 100}%` : null, tol!.abs !== undefined ? `abs ${tol!.abs}` : null].filter(Boolean).join(" or ");
    return c.within
      ? done({ ...paid, verdict: "accepted", usedValue: p.answer, deviation: dev, reason: `answer ${p.answer} is within ${tolText} of ${ref.value} (${ref.source})` })
      : done({ ...paid, verdict: "rejected", usedValue: ref.value, deviation: dev, reason: `answer ${p.answer} differs from ${ref.value} (${ref.source}) by ${c.abs}${c.rel !== null ? ` (${(c.rel * 100).toFixed(3)}%)` : ""}, outside ${tolText}: rejected, the reference value is used` });
  } catch (e) {
    return held(d.redact(`unexpected failure, failing closed: ${msg(e)}`));
  }
}

// ---- crosscheck_verify_receipt: free and read-only -------------------------------------------------------------------------------
export interface VerifyResult { status: "recorded" | "pending" | "error"; message: string; billingProofUrl: string | null; proof: unknown; httpStatus: number | null; }

export async function verifyReceipt(epoch: number, receiptHash: string, d: Pick<Deps, "fetch" | "env" | "redact">): Promise<VerifyResult> {
  if (!Number.isInteger(epoch) || epoch < 0) return { status: "error", message: "epoch must be a non-negative integer", billingProofUrl: null, proof: null, httpStatus: null };
  if (!/^0x[0-9a-fA-F]{64}$/.test(receiptHash)) return { status: "error", message: "receiptHash must be 0x followed by 64 hex characters", billingProofUrl: null, proof: null, httpStatus: null };
  const url = `${nodeOf(d.env)}/v1/blocks/${epoch}/deliveries/${receiptHash}`;
  try {
    const r = await d.fetch(url, { signal: AbortSignal.timeout(30000) });
    let body: unknown = null; try { body = await r.json(); } catch { /* not json */ }
    if (r.status === 200) return { status: "recorded", message: "the node's billing record for this receipt exists", billingProofUrl: url, proof: body, httpStatus: 200 };
    if (r.status === 404) return { status: "pending", message: "pending / no block recorded for this epoch (or no delivery with this hash in it). A testnet epoch takes about an hour to be recorded; check again later.", billingProofUrl: url, proof: body, httpStatus: 404 };
    return { status: "error", message: `the node answered HTTP ${r.status}`, billingProofUrl: url, proof: body, httpStatus: r.status };
  } catch (e) { return { status: "error", message: d.redact(`the node could not be reached: ${msg(e)}`), billingProofUrl: url, proof: null, httpStatus: null }; }
}
