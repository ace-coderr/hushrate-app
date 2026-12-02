// Offline tests: the node, mempool.space and the signer are fakes. Every expected number is worked out in the comment beside it.
import test from "node:test";
import assert from "node:assert/strict";
import { buy, verifyReceipt, DEFAULT_DIAMOND, type Cache, type Deps, type Purchase } from "./buy.js";
import { cacheKey, compare, hourOf, jsonPath, redactor, soleNumber, validTolerance } from "./logic.js";
import { resolveReference } from "./references.js";

const KEY = "0x" + "ab".repeat(32);
const WALLET = "0x3F857679462C80CC4Ffe99635aA3bd6e44FC913e";
const NOW = Date.parse("2026-12-02T10:30:00Z");
const TEMPLATE = `Telegraph Escrow Payment\n\nWallet: {from}\nPay To: ${DEFAULT_DIAMOND.toLowerCase()}\nNetwork: eip155:11155111\nAmount: 10000 uUSDC\nResource: RES\nNonce: {nonce}\nValid After: {validAfter}\nValid Before: {validBefore}`;

interface Fake { deps: Deps; calls: { url: string; paid: boolean }[]; signed: string[]; cache: Map<string, Purchase>; }

/** A node + mempool fake. `answer` is the BTC price the miner returns. */
function fake(opts: { answer?: number; env?: Record<string, string | undefined>; btc?: number | "fail"; noSigner?: boolean; wallet?: string; amount?: string; status?: number } = {}): Fake {
  const calls: Fake["calls"] = []; const signed: string[] = []; const cache = new Map<string, Purchase>();
  const env = { CROSSCHECK_WALLET: WALLET, ...opts.env };
  const f: typeof fetch = async (input, init) => {
    const url = String(input); const headers = new Headers(init?.headers as HeadersInit | undefined); const paid = headers.has("x-payment");
    calls.push({ url, paid });
    const json = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...h } });
    if (url.endsWith("/engine/v1/intents")) return json({ intents: [{ intent_name: "CRYPTO_PRICE_USD", lifecycle_state: "active" }, { intent_name: "OLD", lifecycle_state: "retired" }] });
    if (url.includes("/intents/CRYPTO_PRICE_USD/miners")) return json({ miners: [{ id: "5406", slug: "finwire-crypto-price" }] });
    if (url.includes("mempool.space/api/v1/prices")) return opts.btc === "fail" ? new Response("x", { status: 503 }) : json({ USD: opts.btc ?? 60000 });
    if (url.includes("/engine/v1/ask")) {
      const res = new URL(url).pathname.replace("/engine", "");
      if (!paid) {
        const amount = opts.amount ?? "10000";
        const accepts = [{ scheme: "escrow", network: "eip155:11155111", payTo: DEFAULT_DIAMOND.toLowerCase(), amount, extra: { message: TEMPLATE.replace("RES", res).replace("10000", amount) } }];
        return json({ accepts }, 402, { "payment-required": Buffer.from(JSON.stringify({ accepts })).toString("base64") });
      }
      if (opts.status) return json({ reason: "x" }, opts.status);
      const receipt = { receipt_hash: "0x" + "cd".repeat(32), rail: "escrow", payer: (opts.wallet ?? WALLET).toLowerCase(), miner: "5406", intent: "CRYPTO_PRICE_USD", amount_uusdc: opts.amount ?? "10000", epoch_id: 99 };
      return json({ miner_id: "5406", result: { price_usd: opts.answer ?? 60000, symbol: "BTC" }, field_status: { price_usd: "ok" }, cost_usd: 0.01 }, 200, { "x-payment-response": Buffer.from(JSON.stringify(receipt)).toString("base64") });
    }
    if (url.includes("/v1/blocks/")) return url.includes("/99/") ? json({ ok: true, payer: WALLET }) : json({ error: "no block recorded for this epoch" }, 404);
    return new Response("nf", { status: 404 });
  };
  const c: Cache = { get: (k) => cache.get(k), set: (k, p) => { cache.set(k, p); } };
  const deps: Deps = {
    fetch: f, now: () => NOW, env, cache: c, session: { spentUnits: 0n }, uuid: () => "nonce-1", redact: redactor([KEY]),
    signer: opts.noSigner ? null : { address: WALLET, signMessage: async (m) => { signed.push(m); return "0x" + "11".repeat(65); } },
  };
  return { deps, calls, signed, cache };
}
const btc = (over: Record<string, unknown> = {}) => ({ intent: "CRYPTO_PRICE_USD", reference: { type: "builtin" as const, id: "btc_usd_mempool" }, maxUsd: 0.02, ...over });

// ---- tolerance maths --------------------------------------------------------------------------------------------------
test("tolerance: 0.4167% is inside 0.5% and 0.6% is outside", () => {
  assert.equal(compare(60250, 60000, { pct: 0.005 }).within, true);
  assert.equal(compare(60360, 60000, { pct: 0.005 }).within, false); // 360/60000 = 0.6%
  assert.equal(compare(100.4, 100, { abs: 0.5 }).within, true);
  assert.equal(compare(100.6, 100, { abs: 0.5 }).within, false);
  assert.equal(compare(100.6, 100, { abs: 0.5, pct: 0.01 }).within, true); // 0.6% <= 1% even though abs fails
  assert.equal(compare(-0.05, -0.05, { abs: 0 }).within, true);
  assert.equal(compare(5, 0, { pct: 0.5 }).within, false); // no relative figure against a zero reference
});
test("tolerance: missing or bad tolerance is refused", () => {
  assert.match(validTolerance(undefined)!, /no tolerance/);
  assert.match(validTolerance({})!, /no tolerance/);
  assert.match(validTolerance({ pct: -1 })!, /pct/);
  assert.equal(validTolerance({ abs: 0.01 }), null);
});
test("jsonPath and soleNumber", () => {
  assert.equal(jsonPath({ a: { b: [{ c: 7 }] } }, "a.b[0].c"), 7);
  assert.equal(jsonPath({ a: 1 }, "a.b"), undefined);
  assert.deepEqual(soleNumber({ price: 3, symbol: "x" }), { key: "price", value: 3 });
  assert.equal(soleNumber({ a: 1, b: 2 }), null);
  assert.equal(hourOf(NOW), "2026-12-02T10:00:00Z");
});

// ---- verdicts ---------------------------------------------------------------------------------------------------------
test("accepted: answer within 0.5% of mempool.space, usedValue is the answer, receipt and proof URL returned", async () => {
  const f = fake({ answer: 60100, btc: 60000 }); // 100/60000 = 0.167%
  const r = await buy(btc(), f.deps);
  assert.equal(r.verdict, "accepted");
  assert.equal(r.usedValue, 60100);
  assert.equal(r.referenceValue, 60000);
  assert.equal(r.receiptHash, "0x" + "cd".repeat(32));
  assert.equal(r.epoch, 99);
  assert.equal(r.billingProofUrl, `https://devnode.telegraphprotocol.com/v1/blocks/99/deliveries/${"0x" + "cd".repeat(32)}`);
  assert.equal(r.costUsd, 0.01);
  assert.equal(r.minerId, "5406");
  assert.equal(r.chain, "eip155:11155111");
  assert.equal(r.escrowContract, DEFAULT_DIAMOND.toLowerCase());
  assert.equal(f.signed.length, 1);
});
test("rejected: answer 1.41% away, usedValue is the reference", async () => {
  const f = fake({ answer: 60846, btc: 60000 }); // 846/60000 = 1.41%
  const r = await buy(btc(), f.deps);
  assert.equal(r.verdict, "rejected");
  assert.equal(r.usedValue, 60000);
  assert.equal(r.answer, 60846);
  assert.ok(Math.abs(r.deviation!.rel! - 0.0141) < 1e-9);
  assert.match(r.reason, /rejected/);
});
test("a tighter custom tolerance applies instead of the builtin default", async () => {
  const f = fake({ answer: 60100, btc: 60000 });
  assert.equal((await buy(btc({ tolerance: { pct: 0.001 } }), f.deps)).verdict, "rejected"); // 0.167% > 0.1%
});

// ---- held: fail closed ----------------------------------------------------------------------------------------------------
test("held, and nothing bought, when the builtin reference is unavailable", async () => {
  const f = fake({ btc: "fail" });
  const r = await buy(btc(), f.deps);
  assert.equal(r.verdict, "held");
  assert.equal(r.usedValue, null);
  assert.equal(f.signed.length, 0);
  assert.equal(f.calls.filter((c) => c.paid).length, 0);
});
test("held when a value reference is stale, missing its source, unreadable or in the future", async () => {
  const mk = (ref: unknown) => buy({ intent: "CRYPTO_PRICE_USD", reference: ref as never, tolerance: { pct: 0.01 }, maxUsd: 0.02, minerId: "5406" }, fake().deps);
  const stale = await mk({ type: "value", value: 60000, source: "s", asOf: "2026-12-02T08:00:00Z" }); // 150 min old
  assert.equal(stale.verdict, "held"); assert.match(stale.reason, /stale/);
  assert.match((await mk({ type: "value", value: 60000, source: "", asOf: "2026-12-02T10:29:00Z" })).reason, /no source/);
  assert.match((await mk({ type: "value", value: 60000, source: "s", asOf: "nonsense" })).reason, /not a readable time/);
  assert.match((await mk({ type: "value", value: 60000, source: "s", asOf: "2026-12-02T12:00:00Z" })).reason, /future/);
  assert.equal((await mk({ type: "value", value: NaN, source: "s", asOf: "2026-12-02T10:29:00Z" })).verdict, "held");
});
test("a fresh labelled value reference works, and carries its source and time", async () => {
  const f = fake({ answer: 60010 });
  const r = await buy({ intent: "CRYPTO_PRICE_USD", params: { symbol: "BTC" }, minerId: "5406", reference: { type: "value", value: 60000, source: "my feed", asOf: "2026-12-02T10:25:00Z" }, tolerance: { abs: 50 }, maxUsd: 0.02 }, f.deps);
  assert.equal(r.verdict, "accepted"); assert.equal(r.referenceSource, "my feed"); assert.equal(r.referenceAsOf, "2026-12-02T10:25:00Z");
});
test("url reference: number read by jsonPath; unreachable or no number is held", async () => {
  const f = fake({ answer: 60010 });
  const wrap = f.deps.fetch;
  f.deps.fetch = async (i, o) => String(i).startsWith("https://ref.test/ok") ? new Response(JSON.stringify({ data: { price: "60000" } })) : String(i).startsWith("https://ref.test/bad") ? new Response(JSON.stringify({ x: 1 })) : wrap(i, o);
  const mk = (url: string) => buy({ intent: "CRYPTO_PRICE_USD", params: { symbol: "BTC" }, minerId: "5406", reference: { type: "url", url, jsonPath: "data.price" }, tolerance: { pct: 0.01 }, maxUsd: 0.02 }, f.deps);
  assert.equal((await mk("https://ref.test/ok")).verdict, "accepted");
  const bad = await mk("https://ref.test/bad"); assert.equal(bad.verdict, "held"); assert.match(bad.reason, /no number/);
});
test("held: no tolerance, unknown builtin, builtin for the wrong intent, unknown intent", async () => {
  const f = fake();
  assert.match((await buy({ intent: "CRYPTO_PRICE_USD", minerId: "5406", reference: { type: "value", value: 1, source: "s", asOf: "2026-12-02T10:29:00Z" }, maxUsd: 0.02 }, f.deps)).reason, /no tolerance/);
  assert.match((await buy(btc({ reference: { type: "builtin", id: "nope" } }), f.deps)).reason, /unknown builtin/);
  assert.match((await buy(btc({ intent: "OTHER" }), f.deps)).reason, /compares CRYPTO_PRICE_USD/);
  assert.match((await buy({ intent: "MISSING", minerId: "1", reference: { type: "value", value: 1, source: "s", asOf: "2026-12-02T10:29:00Z" }, tolerance: { abs: 1 }, maxUsd: 0.02 }, f.deps)).reason, /not in the node's live intent list/);
  assert.match((await buy({ intent: "OLD", minerId: "1", reference: { type: "value", value: 1, source: "s", asOf: "2026-12-02T10:29:00Z" }, tolerance: { abs: 1 }, maxUsd: 0.02 }, f.deps)).reason, /retired/);
  assert.equal(f.signed.length, 0);
});
test("held when the paid answer has several numbers and no answerPath", async () => {
  const f = fake();
  const w = f.deps.fetch;
  f.deps.fetch = async (i, o) => { const r = await w(i, o); if (new Headers(o?.headers as HeadersInit).has("x-payment")) { const h = r.headers.get("x-payment-response")!; return new Response(JSON.stringify({ result: { a: 1, b: 2 } }), { headers: { "x-payment-response": h } }); } return r; };
  const r = await buy({ intent: "CRYPTO_PRICE_USD", minerId: "5406", reference: { type: "value", value: 1, source: "s", asOf: "2026-12-02T10:29:00Z" }, tolerance: { abs: 1 }, maxUsd: 0.02 }, f.deps);
  assert.equal(r.verdict, "held"); assert.match(r.reason, /answerPath/); assert.ok(r.receiptHash);
});
test("held (not trusted) when the escrow receipt does not match the payment", async () => {
  const f = fake({ wallet: "0x1111111111111111111111111111111111111111" });
  const r = await buy(btc(), f.deps);
  assert.equal(r.verdict, "held"); assert.match(r.reason, /receipt is missing or does not match/);
});

// ---- builtin hashprice: same-block check -----------------------------------------------------------------------------------
test("hashprice builtin: the reference is the same block's value, and a different returned block is rejected", async () => {
  const f = fake();
  const base = f.deps.fetch;
  f.deps.fetch = async (i, o) => {
    const u = String(i);
    if (u.includes("/intents/MINING_HASHPRICE_VERIFY_GENERAL/miners")) return new Response(JSON.stringify({ miners: [{ id: "4859", slug: "zk-hashprice" }] }));
    if (u.endsWith("/engine/v1/intents")) return new Response(JSON.stringify({ intents: [{ intent_name: "MINING_HASHPRICE_VERIFY_GENERAL", lifecycle_state: "active" }] }));
    if (u.includes("mempool.space/api/v1/blocks/")) return new Response(JSON.stringify([{ height: 1000, difficulty: 2 ** 32, extras: { reward: 312500000 } }]));
    if (u.includes("/engine/v1/ask/4859")) {
      if (!new Headers(o?.headers as HeadersInit).has("x-payment")) return base(i, o);
      const r = await base(i, o);
      return new Response(JSON.stringify({ miner_id: "4859", result: { hashprice_sats_per_ph_day: 312500000 * 1e15 * 86400 / (2 ** 32 * 2 ** 32), block_height: 999 }, field_status: {} }), { headers: { "x-payment-response": r.headers.get("x-payment-response")! } });
    }
    return base(i, o);
  };
  // difficulty is 2^32 here, so the public value = reward * 1e15 * 86400 / (2^32 * 2^32)
  const r = await buy({ intent: "MINING_HASHPRICE_VERIFY_GENERAL", params: { block_height: 1000 }, reference: { type: "builtin", id: "hashprice_block_mempool" }, maxUsd: 0.02 }, f.deps);
  const expected = 312500000 * 1e15 * 86400 / (2 ** 32 * 2 ** 32);
  assert.equal(r.referenceValue, expected);
  assert.equal(r.verdict, "rejected");
  assert.match(r.reason, /block 999, not the requested 1000/);
  assert.equal(r.minerId, "4859");
});

// ---- caps -----------------------------------------------------------------------------------------------------------------
test("per-call cap: a quote above maxUsd is refused before signing", async () => {
  const f = fake();
  const r = await buy(btc({ maxUsd: 0.005 }), f.deps);
  assert.equal(r.verdict, "held"); assert.match(r.reason, /above the per-payment cap/); assert.match(r.reason, /Nothing was signed/);
  assert.equal(f.signed.length, 0);
});
test("hard cap: maxUsd above 3 cents is clamped, and a 4-cent quote is refused, unless the env raises the ceiling", async () => {
  const f = fake({ amount: "40000" });
  const r = await buy(btc({ maxUsd: 1 }), f.deps);
  assert.equal(r.verdict, "held"); assert.match(r.reason, /above the per-payment cap 30000/); assert.ok(r.notes.some((n) => /hard per-call cap/.test(n)));
  assert.equal(f.signed.length, 0);
  const g = fake({ amount: "40000", env: { CROSSCHECK_ALLOW_ABOVE_USD: "0.05" } });
  assert.equal((await buy(btc({ maxUsd: 1 }), g.deps)).verdict, "accepted");
});
test("session cap: the second distinct purchase is refused once the cap would be passed", async () => {
  const f = fake({ env: { CROSSCHECK_SESSION_CAP_USD: "0.015" } });
  assert.equal((await buy(btc(), f.deps)).verdict, "accepted");
  const r = await buy(btc({ params: { symbol: "ETH" } }), f.deps); // a different fact, so not cached
  assert.equal(r.verdict, "held"); assert.match(r.reason, /session cap/);
  assert.equal(f.signed.length, 1);
});
test("a refused or failed payment is held, and a 402 from the node is unbilled", async () => {
  const f = fake({ status: 402 });
  const r = await buy(btc(), f.deps);
  assert.equal(r.verdict, "held"); assert.match(r.reason, /unbilled/);
  assert.equal(f.deps.session.spentUnits, 0n);
});

// ---- cache ----------------------------------------------------------------------------------------------------------------
test("same-hour cache: the same request is paid once, the second answer is free and re-checked against a fresh reference", async () => {
  const f = fake({ answer: 60100, btc: 60000 });
  const a = await buy(btc(), f.deps);
  const paidBefore = f.calls.filter((c) => c.paid).length;
  const b = await buy(btc(), f.deps);
  assert.equal(f.calls.filter((c) => c.paid).length, paidBefore);
  assert.equal(b.cached, true); assert.equal(b.costUsd, 0); assert.equal(b.receiptHash, a.receiptHash);
  assert.equal(f.signed.length, 1);
  assert.equal(f.deps.session.spentUnits, 10000n);
});
test("the cache key changes with the hour, the miner and the params", () => {
  const k = (ms: number, m: string | null, p: unknown) => cacheKey("n", m, "I", p, ms);
  assert.equal(k(NOW, "1", { a: 1 }), k(NOW + 60000, "1", { a: 1 }));
  assert.notEqual(k(NOW, "1", { a: 1 }), k(NOW + 3600000, "1", { a: 1 }));
  assert.notEqual(k(NOW, "1", { a: 1 }), k(NOW, "2", { a: 1 }));
  assert.notEqual(k(NOW, "1", { a: 1 }), k(NOW, "1", { a: 2 }));
});

// ---- wallet and key -------------------------------------------------------------------------------------------------------
test("refuses any key other than the configured wallet, and a missing wallet setting", async () => {
  const f = fake({ env: { CROSSCHECK_WALLET: "0x2222222222222222222222222222222222222222" } });
  const r = await buy(btc(), f.deps);
  assert.equal(r.verdict, "held"); assert.match(r.reason, /Refusing to pay/); assert.equal(f.signed.length, 0);
  const g = fake({ env: { CROSSCHECK_WALLET: undefined } });
  assert.match((await buy(btc(), g.deps)).reason, /CROSSCHECK_WALLET is not set/);
  assert.equal(g.signed.length, 0);
});
test("no key: held with a clear reason, nothing paid", async () => {
  const f = fake({ noSigner: true });
  const r = await buy(btc(), f.deps);
  assert.equal(r.verdict, "held"); assert.match(r.reason, /no wallet configured/);
});

// ---- dry run ---------------------------------------------------------------------------------------------------------------
test("dryRun reads only the free quote: price, payee, chain; it never signs, pays or fetches a reference, and needs no wallet", async () => {
  const f = fake({ noSigner: true, env: { CROSSCHECK_WALLET: undefined } });
  const r = await buy(btc({ dryRun: true }), f.deps);
  assert.equal(r.dryRun, true);
  assert.equal(r.verdict, "held");
  assert.equal(r.quote!.priceUsd, 0.01);
  assert.equal(r.quote!.payTo, DEFAULT_DIAMOND.toLowerCase());
  assert.equal(r.chain, "eip155:11155111");
  assert.equal(r.costUsd, 0);
  assert.equal(f.signed.length, 0);
  assert.equal(f.calls.filter((c) => c.paid).length, 0);
  assert.equal(f.calls.some((c) => c.url.includes("mempool.space")), false);
});
test("dryRun with a funded wallet still never signs or pays", async () => {
  const f = fake();
  await buy(btc({ dryRun: true }), f.deps);
  assert.equal(f.signed.length, 0); assert.equal(f.calls.filter((c) => c.paid).length, 0); assert.equal(f.deps.session.spentUnits, 0n);
});

// ---- the key never leaks ---------------------------------------------------------------------------------------------------
test("the key never appears in any output, even when an error carries it", async () => {
  const f = fake();
  f.deps.fetch = async () => { throw new Error(`boom with ${KEY}`); };
  const r = await buy(btc(), f.deps);
  const s = JSON.stringify(r);
  assert.equal(s.includes(KEY), false); assert.equal(s.includes(KEY.slice(2)), false);
  assert.equal(r.verdict, "held");
  const ok = fake({ answer: 60000 });
  const good = JSON.stringify(await buy(btc(), ok.deps));
  assert.equal(good.includes(KEY), false);
  const redact = redactor([KEY]);
  assert.equal(redact(`x ${KEY} y ${KEY.slice(2)}`), "x [redacted] y [redacted]");
});

// ---- verify receipt -------------------------------------------------------------------------------------------------------
test("verify_receipt: recorded, pending (404) and bad input", async () => {
  const f = fake(); const h = "0x" + "cd".repeat(32);
  const ok = await verifyReceipt(99, h, f.deps); assert.equal(ok.status, "recorded"); assert.match(ok.billingProofUrl!, /\/v1\/blocks\/99\/deliveries\//);
  const pend = await verifyReceipt(100, h, f.deps); assert.equal(pend.status, "pending"); assert.match(pend.message, /pending \/ no block recorded for this epoch/);
  assert.equal((await verifyReceipt(-1, h, f.deps)).status, "error");
  assert.equal((await verifyReceipt(99, "0x12", f.deps)).status, "error");
  assert.equal(f.calls.filter((c) => c.paid).length, 0);
});

// ---- live miner resolution -------------------------------------------------------------------------------------------------
test("builtin miner id is resolved from the live list by slug, not hardcoded", async () => {
  const f = fake();
  const r = await buy(btc({ dryRun: true }), f.deps);
  assert.equal(r.minerId, "5406");
  assert.ok(f.calls.some((c) => c.url.endsWith("/intents/CRYPTO_PRICE_USD/miners")));
  assert.ok(r.notes.some((n) => /resolved from the live list by slug/.test(n)));
});
test("resolveReference unknown builtin is held", async () => {
  const r = await resolveReference({ type: "builtin", id: "x" }, fetch, () => NOW, 60);
  assert.equal(r.ok, false);
});
