import { Fragment, useState } from "react";
import { breakevenUsdPerMwh } from "@hushrate/core";
import { useLedger, usePowerIndex, usePowerTrace, type PowerIndexRow, type PowerReceipt } from "../lib/data";
import { hourLabel, num, shortHash, usd } from "../lib/format";
import { Badge, BreakevenBar, Stat } from "./Widgets";
import { BillingCell } from "./BillingCell";

const CASE_LABEL: Record<string, string> = {
  "run-1-live": "Run 1 · live interval, HB_WEST",
  "run-2-replay": "Run 2 · replay of a published interval, HB_WEST",
  "run-3-live": "Run 3 · live interval, LZ_WEST",
  "failure-negative-price": "Negative price (HB_PAN, replay)",
  "failure-stale-power-price": "Stale power price",
  "failure-mismatch-vs-ercot": "Provider mismatch vs ERCOT",
  "failure-budget-cap": "Budget cap breach",
};
const ROLE: Record<PowerReceipt["role"], string> = { hashprice: "Hashprice", btc: "BTC/USD price", power: "ERCOT power price" };
const label = (r: PowerIndexRow) => CASE_LABEL[r.case ?? ""] ?? r.case ?? r.id;
const secs = (ms: number | null | undefined) => (ms == null ? "n/a" : `${(ms / 1000).toFixed(1)} s`);
const price = (n: number | null | undefined) => (n == null ? "n/a" : usd(n, 2));

/** The power leg: one hand-run decision at a time, with its three receipts and the ERCOT check. Real recorded runs only. */
export function PowerLeg() {
  const index = usePowerIndex();
  const ledger = useLedger();
  const rows = index.data ?? [];
  const runs = rows.filter((r) => (r.case ?? "").startsWith("run-"));
  const failures = rows.filter((r) => (r.case ?? "").startsWith("failure-"));
  const [sel, setSel] = useState<string | null>(null);
  const [effText, setEffText] = useState("");
  const pick = rows.find((r) => r.id === sel) ?? runs[runs.length - 1] ?? rows[rows.length - 1] ?? null;
  const trace = usePowerTrace(pick?.file ?? null);
  const t = pick ? trace.data : null;

  if (index.loading) return <p className="muted">Loading the power leg…</p>;
  if (!rows.length) return <div className="card"><h3>Power leg</h3><p className="muted">No power-leg decision is published yet ({index.error ?? "empty index"}). Nothing is invented in the meantime.</p></div>;

  // The efficiency box recomputes only the breakeven and the call on the RECORDED prices; receipts stay those of the recorded run.
  const effNum = effText.trim() === "" ? null : Number(effText);
  const effOk = effNum !== null && Number.isFinite(effNum) && effNum > 0;
  const recomputed = !!t && effOk && effNum !== t.site.efficiency_j_per_th;
  const be = t ? (recomputed ? breakevenUsdPerMwh(t.inputs.hashprice_usd_per_ph_day, effNum) : t.breakeven_usd_per_mwh) : null;
  const used = t?.power.used_usd_per_mwh ?? null;
  const action = !t ? "HOLD" : t.decision.action === "HOLD" || be === null || used === null ? t.decision.action : be > used ? "RUN" : "CURTAIL";

  return (
    <div className="power">
      <div className="row-between">
        <label className="field inline">Decision
          <select value={pick?.id ?? ""} onChange={(e) => { setSel(e.target.value); setEffText(""); }}>
            <optgroup label="Runs">{runs.map((r) => <option key={r.id} value={r.id}>{label(r)}</option>)}</optgroup>
            <optgroup label="Failure cases">{failures.map((r) => <option key={r.id} value={r.id}>{label(r)}</option>)}</optgroup>
          </select>
        </label>
        <span className="chip">Testnet · started by hand · no real energy dispatched</span>
      </div>

      {trace.loading && <p className="muted">Loading the decision…</p>}
      {t && pick && (
        <>
          <article className="card power-card">
            <div className="card-top">
              <div>
                <h3>{t.interval.settlement_point} <span className="muted">· ERCOT real-time</span></h3>
                <p className="mono muted">{hourLabel(t.interval.start_utc)} to {hourLabel(t.interval.end_utc).slice(-9)}{t.interval.ercot_interval_ending ? ` · ERCOT page: interval ending ${t.interval.ercot_interval_ending}, Central time` : ""}</p>
              </div>
              <Badge action={action} />
            </div>
            <p className="power-why">{recomputed ? `Recomputed for ${effNum} J/TH on the recorded prices: breakeven ${price(be)} per MWh against a power price of ${price(used)}.` : t.decision.reason}</p>

            <section className="stats power-stats">
              <Stat value={price(be)} label="breakeven $/MWh" sub={`hashprice ${price(t.inputs.hashprice_usd_per_ph_day)} per PH/s/day ÷ (0.024 × ${recomputed ? effNum : t.site.efficiency_j_per_th} J/TH)`} />
              <Stat value={price(used)} label="power price used, $/MWh" sub={t.power.used_source === "ercot_reference" ? "ERCOT's published value (provider rejected)" : t.power.used_source === "telegraph" ? "bought from Telegraph, equals ERCOT" : "none"} />
              <Stat value={action} label="decision" sub={t.interval.mode.split(" (")[0]} />
            </section>
            {be !== null && used !== null && <BreakevenBar price={Math.max(used, 0)} breakeven={be} />}
            {used !== null && used < 0 && <p className="small muted">Negative price, used exactly as ERCOT published it: the site would be paid to consume.</p>}

            <label className="field eff">Fleet efficiency, J/TH <small>an input, not a real site. Recorded run used {t.site.efficiency_j_per_th} ({t.site.efficiency_label}).</small>
              <input inputMode="decimal" value={effText} placeholder={String(t.site.efficiency_j_per_th)} onChange={(e) => setEffText(e.target.value)} aria-invalid={effText !== "" && !effOk} />
            </label>
            {effText !== "" && !effOk && <p className="errors">Enter a number above 0.</p>}
          </article>

          <h3>ERCOT check</h3>
          <div className="card">
            <dl className="kv-text">
              <dt>Paid price</dt><dd className="mono">{price(t.power.price_paid_usd_per_mwh)} per MWh</dd>
              <dt>ERCOT published</dt><dd className="mono">{price(t.reference.value_usd_per_mwh)} per MWh{t.reference.interval_ending ? ` (operating day ${t.reference.operating_day}, interval ending ${t.reference.interval_ending})` : ""}</dd>
              <dt>Comparison</dt><dd>{t.reference.comparator}, rounding tolerance {t.reference.tolerance_usd_per_mwh} $/MWh. Deviation {t.reference.deviation_abs_usd_per_mwh === null ? "n/a" : `${t.reference.deviation_abs_usd_per_mwh} $/MWh`}. <span className={`badge ${t.reference.verdict === "match" ? "run" : t.reference.verdict === "not_checked" ? "hold" : "cut"}`}>{t.reference.verdict.replace(/_/g, " ")}</span></dd>
              <dt>Reference source</dt><dd>{t.reference.source}. The page said "Last Updated: {t.reference.page_last_updated}" on its own clock (Central standard time).</dd>
              {t.notes.map((n) => <Fragment key={n}><dt>Note</dt><dd>{n}</dd></Fragment>)}
            </dl>
          </div>

          <h3>Receipts behind this decision</h3>
          {t.receipts.length === 0 ? <p className="muted">No purchase was needed or made for this decision: {t.decision.reason}</p> : (
            <div className="scroll"><table>
              <thead><tr><th>Purchase</th><th>Miner</th><th>Paid</th><th>Receipt hash</th><th>Epoch</th><th>Billing</th><th>This run</th></tr></thead>
              <tbody>{t.receipts.map((r) => {
                const row = (ledger.data ?? []).find((x) => x.receipt_hash?.toLowerCase() === r.receipt_hash?.toLowerCase());
                return (
                  <tr key={r.role}>
                    <td>{ROLE[r.role]}</td>
                    <td>{r.miner_id}{r.miner_name ? ` · ${r.miner_name}` : ""}</td>
                    <td className="mono">{usd(r.price_paid_usd, 2)}</td>
                    <td className="mono">{r.receipt_hash ? <a href={`#/receipts?hash=${r.receipt_hash}`} title={r.receipt_hash}>{shortHash(r.receipt_hash)}</a> : "n/a"}</td>
                    <td className="mono">{r.epoch_id ?? "n/a"}</td>
                    <td>{row ? <BillingCell r={row} /> : r.billing_proof_url ? <a href={r.billing_proof_url} target="_blank" rel="noopener noreferrer">billing proof</a> : "n/a"}</td>
                    <td>{r.reused ? "reused: bought earlier" : "bought by this run"}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          )}
          <p className="small muted">Cost of this decision: {usd(t.cost.decision_cost_usd, 2)} for the receipts it rests on; this run paid {usd(t.cost.spent_this_run_usd, 2)} itself. Hashprice and BTC price are bought once per UTC hour and shared; a power price is bought once per interval. Command time {secs(t.latency_ms.total)}. Escrow rail on {t.payment.network}, contract {shortHash(t.payment.pay_to_from_402 ?? t.payment.escrow_diamond_pinned, 8, 6)}. Billing proofs answer 404 until the escrow epoch is recorded (about an hour on the testnet).</p>
        </>
      )}

      <h3>Failure cases, run for real</h3>
      <div className="scroll"><table>
        <thead><tr><th>Case</th><th>Result</th><th>What happened</th><th>Spent</th></tr></thead>
        <tbody>{failures.map((r) => (
          <tr key={r.id}><td>{label(r)}</td><td><Badge action={r.action} /></td><td>{r.reason}</td><td className="mono">{usd(r.spent_this_run_usd, 2)}</td></tr>
        ))}</tbody>
      </table></div>
      <p className="small muted">All {num(rows.length)} decisions are real calls, real receipts and the real ERCOT reference; none is simulated. The mismatch row reproduces a mistake made while probing (the page's clock read as UTC instead of Central), so it is not a provider fault. The negative price is HB_PAN's published −0.05.</p>
    </div>
  );
}
