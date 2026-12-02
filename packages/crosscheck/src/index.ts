// hushrate-crosscheck: MCP stdio server. Three tools: crosscheck_buy, crosscheck_verify_receipt, crosscheck_references.
// The wallet key comes only from the environment (CROSSCHECK_PRIVATE_KEY), never from tool input, and is never printed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { privateKeyToAccount } from "viem/accounts";
import { buy, verifyReceipt, DEFAULT_DIAMOND, DEFAULT_NETWORK, type Cache, type Deps, type Purchase, type Signer } from "./buy.js";
import { redactor } from "./logic.js";
import { BUILTINS } from "./references.js";

const env = process.env;
const redact = redactor([env.CROSSCHECK_PRIVATE_KEY]);

/** The signer, or null when no usable key is set. A malformed key is reported without echoing it. */
function makeSigner(): { signer: Signer | null; problem: string | null } {
  const k = env.CROSSCHECK_PRIVATE_KEY?.trim();
  if (!k) return { signer: null, problem: null };
  try {
    const account = privateKeyToAccount((k.startsWith("0x") ? k : `0x${k}`) as `0x${string}`);
    return { signer: { address: account.address, signMessage: (message) => account.signMessage({ message }) }, problem: null };
  } catch { return { signer: null, problem: "CROSSCHECK_PRIVATE_KEY is set but is not a valid private key" }; }
}
const { signer, problem: keyProblem } = makeSigner();

/** Same-hour cache on disk, so a second process in the same hour does not pay for the same fact again. */
function fileCache(): Cache {
  const dir = env.CROSSCHECK_CACHE_DIR || join(homedir(), ".hushrate-crosscheck");
  const file = join(dir, "cache.json");
  const load = (): Record<string, Purchase> => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; } };
  return {
    get: (k) => load()[k],
    set: (k, p) => { try { mkdirSync(dir, { recursive: true }); const all = load(); const hour = k.slice(-23); for (const key of Object.keys(all)) if (!key.endsWith(hour)) delete all[key]; all[k] = p; writeFileSync(file, JSON.stringify(all)); } catch { /* an unwritable cache only loses the cross-process saving */ } },
  };
}

const deps: Deps = { fetch, now: () => Date.now(), env, signer, cache: fileCache(), session: { spentUnits: 0n }, uuid: randomUUID, redact };
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: redact(JSON.stringify(v, null, 2)) }] });

const server = new McpServer({ name: "hushrate-crosscheck", version: "0.1.0" });

const reference = z.discriminatedUnion("type", [
  z.object({ type: z.literal("builtin"), id: z.string().describe("A builtin id from crosscheck_references") }),
  z.object({ type: z.literal("value"), value: z.number(), source: z.string().describe("Where the value comes from, e.g. 'ERCOT real_time_spp page, HB_WEST, interval ending 2330'"), asOf: z.string().describe("ISO time the value was true for; older than CROSSCHECK_MAX_REF_AGE_MIN (60) makes the verdict 'held'") }),
  z.object({ type: z.literal("url"), url: z.string().url(), jsonPath: z.string().describe("Path to the number in the JSON, e.g. USD or data.price") }),
]);

server.registerTool("crosscheck_buy", {
  description: "Buy ONE answer from the Telegraph network through its escrow rail (Ethereum Sepolia test USDC), compare it with a named truth source, and return a verdict: accepted (within tolerance), rejected (outside it; usedValue is then the reference), or held (anything unclear, including a stale or missing reference; nothing is trusted). Returns the receipt hash, epoch and billing-proof URL. With dryRun true it only reads the free unpaid 402 quote (price, payee, chain) and never signs or pays, so it works with no funds. Guards: per-call cap (hard max $0.03), per-session cap, same-hour cache, only the configured wallet.",
  inputSchema: {
    intent: z.string().describe("A Telegraph intent name, e.g. CRYPTO_PRICE_USD"),
    params: z.record(z.string(), z.unknown()).optional().describe("Intent params; filled in for builtin references"),
    minerId: z.string().optional().describe("Miner id. Omitted: resolved from the node's live list (builtins) or routed by the node"),
    reference,
    tolerance: z.object({ pct: z.number().optional().describe("0.005 means 0.5%"), abs: z.number().optional() }).optional().describe("Required unless the reference is a builtin (which has its own default). Within tolerance if either bound holds."),
    maxUsd: z.number().describe("Most you allow this call to cost, in USD. Capped at 0.03 unless CROSSCHECK_ALLOW_ABOVE_USD raises it"),
    dryRun: z.boolean().optional().describe("true: read the free 402 quote only; nothing is signed or paid"),
    answerPath: z.string().optional().describe("Path to the number inside the answer's result when it has several numeric fields"),
  },
}, async (args) => {
  if (keyProblem && !args.dryRun) return text({ verdict: "held", reason: `${keyProblem}. Nothing was paid.` });
  return text(await buy(args as never, deps));
});

server.registerTool("crosscheck_verify_receipt", {
  description: "Free and read-only. Looks up Telegraph's billing record for an escrow receipt: GET /v1/blocks/{epoch}/deliveries/{receiptHash}. Returns the proof, or says honestly that it is pending (the epoch's block is not recorded yet; about an hour on the testnet).",
  inputSchema: { epoch: z.number().int().describe("The epoch from the receipt"), receiptHash: z.string().describe("0x + 64 hex characters") },
}, async ({ epoch, receiptHash }) => text(await verifyReceipt(epoch, receiptHash, deps)));

server.registerTool("crosscheck_references", {
  description: "Lists the builtin references that crosscheck_buy can use, what each compares against, and its default tolerance. Anything else (ERCOT, another API) goes through reference.type 'value' (with source and asOf) or 'url' (with a jsonPath).",
  inputSchema: {},
}, async () => text({
  builtins: BUILTINS.map((b) => ({ id: b.id, intent: b.intent, compares: b.compares, defaultTolerance: b.defaultTolerance, answerPath: b.answerPath, miner: `resolved at call time from the live node by slug "${b.minerSlug}"` })),
  other: ["value: { type: 'value', value, source, asOf } (held if older than CROSSCHECK_MAX_REF_AGE_MIN, default 60 minutes)", "url: { type: 'url', url, jsonPath } (fetched at call time; held if unreachable or no number at the path)"],
  network: { chain: env.CROSSCHECK_NETWORK ?? DEFAULT_NETWORK, escrowContractPin: env.CROSSCHECK_ESCROW_DIAMOND ?? DEFAULT_DIAMOND, testnetOnly: true },
  wallet: signer ? { configured: true, address: signer.address } : { configured: false, note: "dryRun and verify_receipt need no wallet" },
}));

async function main() { await server.connect(new StdioServerTransport()); }
main().catch((e) => { console.error(redact(`hushrate-crosscheck failed to start: ${e instanceof Error ? e.message : String(e)}`)); process.exitCode = 1; });
