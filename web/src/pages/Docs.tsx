import { PageHead } from "../components/Layout";
import { MainnetReadiness } from "../components/MainnetReadiness";

const mcpConfig = `{
  "mcpServers": {
    "hushrate": {
      "command": "node",
      "args": ["/absolute/path/to/hushrate-app/packages/mcp/dist/index.js"]
    }
  }
}`;

export function Docs() {
  return (
    <>
      <PageHead kicker="Docs" title="Use it, check it, run your own.">
        A short tutorial, the limits in plain language, and how to plug Hushrate into an MCP client.
      </PageHead>

      <nav className="toc" aria-label="On this page">
        <button type="button" onClick={() => { document.getElementById("commercial")?.scrollIntoView(); }}>Commercial case</button>
        <button type="button" onClick={() => { document.getElementById("acceptance")?.scrollIntoView(); }}>Data acceptance</button>
        <button type="button" onClick={() => { document.getElementById("power")?.scrollIntoView(); }}>Power leg</button>
        <button type="button" onClick={() => { document.getElementById("crosscheck")?.scrollIntoView(); }}>Crosscheck tool</button>
        <button type="button" onClick={() => { document.getElementById("read")?.scrollIntoView(); }}>Read the desk</button>
        <button type="button" onClick={() => { document.getElementById("site")?.scrollIntoView(); }}>Add your site</button>
        <button type="button" onClick={() => { document.getElementById("verify")?.scrollIntoView(); }}>Verify a receipt</button>
        <button type="button" onClick={() => { document.getElementById("run")?.scrollIntoView(); }}>Run your own agent</button>
        <button type="button" onClick={() => { document.getElementById("limits")?.scrollIntoView(); }}>Limits</button>
        <button type="button" onClick={() => { document.getElementById("mainnet")?.scrollIntoView(); }}>Path to mainnet</button>
        <button type="button" onClick={() => { document.getElementById("mcp")?.scrollIntoView(); }}>MCP</button>
      </nav>

      <article className="prose">
        <h2 id="commercial">The commercial case</h2>
        <p>Five questions, answered plainly. Nothing below is a measured result, a customer claim or a promised saving: the product is a testnet prototype, and any dollar figure shown with the sample fleet is arithmetic on labelled demo assumptions.</p>

        <h3>1 · Who is it for?</h3>
        <p>Bitcoin miners and compute operators whose power is priced by the hour or by the five minutes at a wholesale node, and who decide each hour whether a site should run or curtail. Today that means sites that settle against a CAISO node, since that is the market the tape covers.</p>

        <h3>2 · What does it improve?</h3>
        <p>It replaces a manual, per-person check with one repeatable calculation per site, for each recorded hour: revenue from the hashprice and BTC price, minus the energy bill at the current power price plus your own adder, giving RUN, CURTAIL or HOLD and the power price at which the answer flips (the breakeven). The improvement is consistency and auditability: every input has a source label, the paid inputs are checked against public data, and each purchase has a receipt anyone can look up. It does not claim a dollar saving.</p>

        <h3>3 · What does it do today?</h3>
        <ul>
          <li>When running, records an hourly market tape: hashprice and BTC/USD bought from the Telegraph network (each accepted only if it verifies against mempool.space), plus CAISO real-time and day-ahead prices for three nodes.</li>
          <li>Computes decisions in your browser from your own site inputs, with a what-if calculator, a 24-hour dispatch tape and a ledger of every paid request.</li>
          <li>Lets you re-verify a tape yourself: recompute the hashprice of the bought block, re-apply the BTC rule, check the payment transaction on Sepolia.</li>
          <li>Exposes the same data and decision math to AI agents through an MCP server.</li>
          <li><b>Power leg (ERCOT).</b> A third paid call, started by hand: the real-time power price at an ERCOT settlement point, checked against ERCOT's own published price, giving a RUN, CURTAIL or HOLD with three receipts behind it (see the Power leg section). Testnet; no real energy was dispatched.</li>
          <li><b>Paused now.</b> Automation is off while GitHub reviews the original repository, so nothing runs on a schedule; the hourly tapes are the snapshot, and the only purchases since are the hand-started power-leg runs of 2 Dec 2026. When it ran, a wallet that could not pay, or terms Hushrate does not allow, meant labelled public values instead (a "Paid data paused" banner after two such hours).</li>
        </ul>
        <p>It runs on Ethereum Sepolia with test USDC only. It does not switch hardware, and it has no customers or measured savings to report.</p>

        <h3>4 · Why would someone adopt it?</h3>
        <ul>
          <li><b>Your numbers stay yours.</b> Sites live in your browser's local storage; the published files hold market data only.</li>
          <li><b>You do not have to trust it.</b> The Proof page recomputes the inputs and checks the payment on a public chain.</li>
          <li><b>The data is cheap relative to the decision.</b> One tape serves any number of sites, so the data cost does not grow with your fleet (table below).</li>
          <li><b>It is open and scriptable.</b> The decision math is a small tested package, and an MCP tool lets an agent ask the same question.</li>
        </ul>
        <p>The honest caveat: whether the economics hold for a real operator is untested here. The first step to find out is to enter your real sites and read a few days of decisions against what you actually did.</p>

        <h3>5 · How can I try it?</h3>
        <ol>
          <li>Open <a href="#/sites">Sites</a>, replace the sample fleet with your load (MW), efficiency (J/TH), pricing node and power adder.</li>
          <li>Open the <a href="#/desk">Desk</a> for this hour's decision and breakeven, and the 24-hour tape as it fills.</li>
          <li>Move the inputs on <a href="#/whatif">What-if</a> to see where RUN turns into CURTAIL.</li>
          <li>Check a tape on <a href="#/proof">Proof</a>, or run the agent yourself with a test wallet (see below).</li>
        </ol>

        <h3>What the intelligence costs</h3>
        <p>Hushrate's only running cost is the data it buys. CAISO and mempool.space are free. Test-USDC figures at $0.01 per request:</p>
        <div className="scroll">
          <table>
            <thead><tr><th>Item</th><th>Requests</th><th>Cost</th></tr></thead>
            <tbody>
              <tr><td>Hashprice (Telegraph, pinned miner)</td><td className="mono">1 per hour</td><td className="mono">$0.01</td></tr>
              <tr><td>BTC/USD price (Telegraph, pinned miner)</td><td className="mono">1 per hour</td><td className="mono">$0.01</td></tr>
              <tr><td>CAISO prices, mempool.space</td><td className="mono">free</td><td className="mono">$0.00</td></tr>
              <tr><td><b>Per hourly run</b></td><td className="mono">2</td><td className="mono"><b>$0.02</b></td></tr>
              <tr><td><b>Per day (24 runs)</b></td><td className="mono">48</td><td className="mono"><b>$0.48</b></td></tr>
              <tr><td>19 days of hourly runs</td><td className="mono">912</td><td className="mono">$9.12</td></tr>
              <tr><td>Per 30 days</td><td className="mono">1,440</td><td className="mono">$14.40</td></tr>
              <tr><td>Per extra site</td><td className="mono">0</td><td className="mono">$0.00</td></tr>
              <tr><td>One 8 USDC escrow deposit (18 Nov) covers</td><td className="mono">800</td><td className="mono">about 16 days</td></tr>
            </tbody>
          </table>
        </div>
        <p>Safety limits: at most 3 paid calls per run, at most 3 cents per payment, and the agent checks the wallet's balance of the pinned token before every run. The recorded total is on <a href="#/receipts">Receipts</a>.</p>

        <h2 id="rails">How the data is paid for</h2>
        <p>Hushrate tries three ways of getting each reading, in this order, and labels which one it used:</p>
        <div className="scroll">
          <table>
            <thead><tr><th>Order</th><th>Rail</th><th>What happens</th><th>Proof it leaves</th></tr></thead>
            <tbody>
              <tr><td>1</td><td><b>Escrow</b></td><td>The wallet deposited 8 USDC once into Telegraph's escrow (an on-chain transaction). Each call is then authorised by a signed message and charged to that balance in the node's epoch ledger. No facilitator, no per-call transaction.</td><td>A <code>receipt_hash</code> and an epoch, plus a billing check against the node's delivery record. <b>Not a per-call transaction hash.</b></td></tr>
              <tr><td>2</td><td>Exact (settlement)</td><td>The earlier way: a signed token authorisation that a facilitator settles on chain for each call. Used only if escrow cannot pay and the wallet can.</td><td>A transaction hash per call.</td></tr>
              <tr><td>3</td><td>Public values</td><td>If neither can pay, the hour uses labelled public values and no miner is called.</td><td>None; the tape says why.</td></tr>
            </tbody>
          </table>
        </div>
        <p>Escrow is used only when its terms match the pins: the Telegraph escrow contract (Diamond) <span className="mono">0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b</span> on Ethereum Sepolia, an amount of at most 3 cents, a message that names that contract, network and the endpoint being called, and a validity window of 90 seconds. If the escrow balance cannot be read, Hushrate does not fall back to settlement: it stays on public values and says why. Why escrow and not the API-key path: on 23 Nov 2026 a member of the Telegraph team said in the hackathon Discord that the ask and direct-ask endpoints return receipts (the agent chat endpoint does not). Telegraph's inference-paths documentation says every paid call returns a <code>signal_hash</code> that commits to the request and the response, retrievable at <code>/engine/v1/signal/{'{hash}'}</code>. The documentation does not describe what an API-key call returns, or whether the node's billing record names the payer for it. Hushrate stays on the escrow rail because its receipts are checked against the node's delivery record naming this wallet as the payer, and it has not tested the API-key path. The funding transactions are on <a href="#/receipts">Receipts</a> and can be checked on the <a href="#/proof">Proof</a> page, which also checks that the node billed an escrow call once its epoch is recorded (up to about an hour later).</p>

        <h2 id="acceptance">Data acceptance</h2>
        <p>Each run buys a hashprice reading and uses it only if it passes a check against public chain data. This is how often the Telegraph miner passed, what the check is, and what happens when it does not.</p>
        <div className="scroll">
          <table>
            <thead><tr><th>Period</th><th>Purchases</th><th>Accepted by the old rule (within 1% of the 144-block mean)</th><th>Within 1% of the public value of the block the miner returned</th></tr></thead>
            <tbody>
              <tr><td>2026-11-12 16:10 to 2026-11-14 07:17 UTC</td><td className="mono">38</td><td className="mono">29 of 38 (76.3%)</td><td className="mono">38 of 38 (100%)</td></tr>
              <tr><td>The 24 hours 2026-11-13 07:17 to 2026-11-14 07:17 UTC</td><td className="mono">26</td><td className="mono">17 of 26 (65.4%)</td><td className="mono">26 of 26 (100%)</td></tr>
            </tbody>
          </table>
        </div>
        <ul>
          <li><b>What the diagnosis found.</b> The miner computes the hashprice of one block, the latest, and matched the public value of that block exactly in every purchase (median difference 0.00%). The old rule compared it with a 144-block mean. After the difficulty adjustment at block 975744 (-9.13%) that mean mixed two difficulty regimes and sat about 9% low for a day, so accurate values were rejected; the remaining rejections were ordinary single-block fee noise of 1.05% to 1.78%. The miner's data was not wrong.</li>
          <li><b>The rule now.</b> The bought value must come from a successful call with the fields we use marked ok, for the block we asked about, and be within 1% of the public hashprice of that same block, which your browser recomputes on the Proof page. The 1% limit was not widened. The right-hand column is that rule replayed on the recorded data. No separate live rate under the new rule is reported here.</li>
          <li><b>The fallback.</b> If the Telegraph value is unavailable or fails, the public value of the latest block is used, with the same definition, and the tape says why. A second miner is tried only when the first signed no payment, so hashprice is never bought twice in one hour.</li>
          <li><b>Old tapes</b> keep the rule they were recorded under, and Proof re-applies that rule to them.</li>
        </ul>
        <p>The full table, the hypotheses tested (different window, different fee definition, lag, fee spikes) and the evidence are in <code>docs/hashprice-drift.md</code> in the repository.</p>

        <h2 id="power">Power leg (ERCOT)</h2>
        <p>A third paid call joins the hashprice and the BTC price: the real-time power price at an ERCOT settlement point, bought from Telegraph (<code>GRID_POWER_PRICE_GENERAL</code>, miner 6022, $0.01) over the same escrow rail, wallet and signing. It is <b>testnet only</b> and <b>started by hand</b>; the agent stays paused. <b>No real energy was dispatched</b>: a decision is a recommendation.</p>
        <ul>
          <li><b>Breakeven.</b> Hashprice in dollars per PH/s per day, divided by 0.024 times the fleet efficiency in J/TH, gives the power price in $/MWh at which a fleet earns exactly its electricity cost. RUN below it, CURTAIL above it. The efficiency is an input: the default 25 J/TH is an assumed placeholder, not a real site.</li>
          <li><b>HOLD.</b> When the power price is stale (more than 60 minutes since its interval ended), missing or rejected, when hashprice or BTC price is missing, or when a spending cap refused the purchase. A negative price is used exactly as ERCOT published it.</li>
          <li><b>The check.</b> The bought price is compared with ERCOT's published real-time price for the same point and interval, exact at two decimals (tolerance 0.005 $/MWh). A mismatch is rejected and ERCOT's value is used. ERCOT's page is on Central time; that was established with two paid probes, not assumed.</li>
          <li><b>Three receipts per decision</b> (hashprice, BTC price, power price), each with Telegraph's billing-proof link, shown on the <a href="#/desk">Desk</a> and the <a href="#/receipts">Receipts</a> page. Billing proofs answer 404 until the escrow epoch is recorded, about an hour on the testnet.</li>
          <li><b>Cost and limits.</b> $0.03 per decision when all three are bought, $0.01 for another interval in the same UTC hour. At most 3 cents per payment and 3 paid calls per run; hashprice and BTC are bought once per UTC hour and a power price once per interval; only the configured wallet and the pinned contract are paid.</li>
          <li><b>Runs on 2 Dec 2026.</b> Three RUN decisions, each equal to ERCOT's value, and four failure cases run for real: a negative price, a stale price, a mismatch against ERCOT (this one reproduces a time-zone mistake of mine on purpose, so it is not a provider fault) and a budget-cap breach. Full results, limits and the evidence are in <code>docs/power-leg.md</code>.</li>
          <li><b>MCP.</b> The tool <code>hushrate_power_decision</code> returns a recorded decision with its receipts and billing-proof URLs. The MCP server holds no key and pays nothing.</li>
        </ul>

        <h2 id="crosscheck">Crosscheck: an installable MCP tool</h2>
        <p><b>hushrate-crosscheck</b> is a small MCP server that buys one Telegraph answer through the escrow rail, compares it with a truth source you name, and returns a verdict (<code>accepted</code>, <code>rejected</code> with the reference value to use instead, or <code>held</code> when anything is unclear) with a receipt hash, epoch and billing-proof link. Testnet only. It also has spend caps (3 cents per call, a per-session cap), a same-hour cache so one fact is not paid for twice, and a wallet check. With <code>dryRun</code> it only reads the free price quote, so you can try it with no funds.</p>
        <pre>npx -y https://ace-coderr.github.io/hushrate-app/hushrate-crosscheck-0.1.0.tgz</pre>
        <p>Builtin references are the BTC price (mempool.space, 0.5%) and the same-block hashprice (1%); anything else is passed in with its source and time. Read the <a href="https://github.com/ace-coderr/hushrate-app/blob/main/docs/try-crosscheck.md" target="_blank" rel="noopener noreferrer">5-minute guide</a> or the <a href="https://github.com/ace-coderr/hushrate-app/blob/main/packages/crosscheck/README.md" target="_blank" rel="noopener noreferrer">package README</a> for the client config, the limits and how to fund a test wallet.</p>

        <h2 id="read">How to read the desk</h2>
        <ul>
          <li><b>Stat trio.</b> Hashprice (what one PH/s earns per day), the BTC price used to turn sats into dollars, and the Bitcoin block the tape was recorded at.</li>
          <li><b>Power table.</b> One row per CAISO node. Real-time is the latest five-minute price; day-ahead is the hourly auction price. Decisions use real-time when CAISO has it and day-ahead otherwise, and the last column says which.</li>
          <li><b>Dispatch tape.</b> One cell per UTC hour for the site you pick. Amber is RUN, cyan is CURTAIL, grey is HOLD. Grey means the hour has no tape or an input was missing, never a guessed value.</li>
          <li><b>Site cards.</b> Revenue minus power cost is the daily margin. The bar shows today's power price against the breakeven price, which is the price at which margin hits your minimum.</li>
        </ul>

        <h2 id="site">Add your site</h2>
        <ol>
          <li>Open <a href="#/sites">Sites</a>. The sample fleet is only a demo, so replace it.</li>
          <li>Enter load in MW, fleet efficiency in J/TH (the miner spec sheet lists it), the pricing node, and a power adder in $/MWh for delivery, fees and overhead.</li>
          <li>Press Save. Your sites are kept in this browser's local storage and are never uploaded. Use Export JSON to back them up or move them to another browser.</li>
        </ol>
        <p>Hashrate is derived as load divided by efficiency, and energy per day is load times 24 hours. That is the whole model.</p>

        <h2 id="verify">Verify a receipt</h2>
        <ol>
          <li>Open <a href="#/proof">Proof</a> and press Recompute. Your browser reads the last 144 blocks from mempool.space and rebuilds the 144-block mean (context).</li>
          <li>The page applies the agent's rule to the bought value: required fields ok, same block height, within 1% of the public hashprice of that same block, which it recomputes from the block's reward and difficulty. Tapes recorded before 2026-11-14 are checked with the rule they were recorded under (the 144-block mean) and labelled as legacy.</li>
          <li>Pick a payment and press Check on Sepolia. A public RPC returns the transaction and the page finds the test-USDC transfer from the payer.</li>
          <li><a href="#/receipts">Receipts</a> lists every paid request with its receipt hash and an explorer link, so you can also check by hand.</li>
        </ol>

        <h2 id="run">Run your own agent</h2>
        <pre><code>{`git clone https://github.com/ace-coderr/hushrate-app.git
cd hushrate-app
npm install
cp .env.example .env      # set EVM_PRIVATE_KEY to a Sepolia TEST wallet
npm run wallet            # test ETH and test USDC of the configured wallet
npm run agent -- --no-pay --dry # free: public sources only, writes nothing
npm run agent             # pays for two readings, writes data/`}</code></pre>
        <p>Before paid calls with your own test wallet, set <code>expected_wallet</code> in <code>config/networks.json</code> to its address: the agent refuses a key that does not control that address. Fund Telegraph's escrow with the previous test USDC (0xcc194e…Ae17): mint it with <code>npm run mint -w agent -- --confirm</code>, then run <code>npx tsx scripts/fund-escrow.ts</code> to see the plan and add <code>--execute</code> to deposit. The wallet also needs a little Sepolia test ETH. The exact (settlement) rail can also use Circle's test USDC from <a href="https://faucet.circle.com/" target="_blank" rel="noopener noreferrer">Circle's faucet</a>, but on 22 Nov 2026 the node offered only escrow on Sepolia. The agent pays at most 3 cents per payment and at most 3 paid calls per run, never retries a settled payment, pays only the pinned payees, and makes no paid calls when it cannot cover the run.</p>

        <h2 id="repro">Reproduce the build</h2>
        <pre><code>{`npm test                    # all tests: core, MCP, agent, web
npm run typecheck
npm run build -w web        # static site in web/dist
npm run build -w packages/mcp`}</code></pre>

        <h2 id="why-paid">Why paid, verifiable data</h2>
        <p>Telegraph asked builders to compare against strong frontier models, so Hushrate asked a frontier chat assistant the same two questions around the 16:00 UTC tape of 22 Nov 2026 and put the answers next to the bought and public values on the <a href="#/proof">Proof</a> page. This is two manual samples, not a benchmark, and results vary by model and time.</p>
        <ul>
          <li><b>Bitcoin price.</b> With web search on the assistant answered $83,000 (+36.2% against the $60,924.90 bought from Telegraph; it later called that figure stale). Without search it answered $80,000 (+31.3%). The public price recorded with the purchase was $60,985.</li>
          <li><b>Hashprice.</b> With web search it answered 42,950 sats per PH per day (−8.0% against Telegraph's 46,662.7). Without search it answered 47,000 (+0.7%), a figure it derived from block rewards, an assumed 5% in fees and an assumed hashrate of about 1,000 EH/s. The public single-block value Hushrate recomputed for the same block was 46,662.7.</li>
        </ul>
        <p>What the samples illustrate is narrower than who is right. A value bought through Hushrate arrives with a receipt hash, is checked against public chain data before it is used, and has a billing record on Telegraph's side. A chat answer carries none of those, so there is nothing to check it against except the same public sources.</p>
        <p><b>Reproduce it.</b> Pick a recorded hour (the tape in <code>data/market</code>, its receipts in <code>data/receipts</code>). Ask a frontier assistant the two questions word for word, once with web search on and once with "Do not search the web or use any tools. Answer from your own knowledge only." Compare each number with that hour's Telegraph and public values: the difference is (answer minus reference) divided by the reference. The pasted answers and the arithmetic are in <code>data/frontier-check.json</code>, generated by <code>scripts/frontier-check.mts</code>.</p>

        <h2 id="limits">Limits, in plain language</h2>
        <ul>
          <li><b>Testnet only.</b> Payments are Sepolia test USDC. Nothing touches mainnet or real money.</li>
          <li><b>Settlement outage and move to escrow (updated 19 Nov 07:30 UTC).</b> Since 17 Nov 20:17 UTC every paid purchase failed at Telegraph's settlement step: the node accepted the signed payment, then its call to the facilitator (facilitator.x402.rs/settle) timed out and it answered HTTP 402. The tapes for those hours are public-only and labelled that way, and no funds moved: the wallet balances did not change and a failed payment is not counted as a purchase. The last hour that bought paid data was 06:00 UTC on 17 Nov (07:00 to 19:00 UTC that day failed for the payment-asset reasons in the next item). On 18 Nov at 20:23 UTC the wallet funded Telegraph's escrow with 8 USDC in one deposit, and the agent now pays from escrow first (no facilitator, no per-call transaction), then by settlement, then falls back to labelled public values. It recovered: the 21:00 UTC tape on 18 Nov (run at 21:17 UTC) was the first hour that bought again, and each following run bought both intents through escrow (22 paid calls through the 07:00 UTC tape on 19 Nov, 18 of them already verified against the node's billing record and the rest waiting for their epoch to be recorded). Escrow balance after that run: 7.78 USDC available.</li>
          <li><b>The payment asset changed once and can again.</b> On 2026-11-17 Telegraph started asking for a different test USDC (and payee). Hushrate had pinned the one asset it paid, so it refused, bought nothing for 7 hourly tapes (07:00 to 13:00 UTC) and used labelled public values until the wallet was funded in the new token and the config updated. No money was lost. It now pays from an allow-list of two assets, says exactly what was asked for, checks funding of the asked-for asset first, and shows a "Paid data paused" banner. See the table in the Path to mainnet section and docs/payment-asset-change.md.</li>
          <li><b>Sample fleet.</b> The default sites are demo assumptions. Decisions are only as good as the load, efficiency and adder you enter.</li>
          <li><b>Day-ahead versus real-time.</b> Real-time prices swing from interval to interval. Hushrate uses the latest published five-minute price and labels it; it is not a forecast.</li>
          <li><b>Hashprice is one block.</b> The value used is the hashprice of the latest block, so it includes that block's fees and can sit a percent or two away from the 144-block mean the tape keeps for context. After a difficulty adjustment it follows the new difficulty immediately, which an average would not.</li>
          <li><b>Telegraph power price and CAISO.</b> For CAISO it was tested and did not match, so the hourly tape's CAISO prices come from CAISO OASIS (the probe report has the numbers). The ERCOT power leg is different: it buys Telegraph's price and checks it against ERCOT's own page.</li>
          <li><b>The ERCOT reference is a transcription, not a live feed.</b> ERCOT's site blocked the machine that built this, so the reference is read from phone screenshots of ERCOT's page, and a decision can only be verified for an interval that reference covers. The power-leg decisions are recommendations: no real energy was dispatched.</li>
          <li><b>One node set.</b> The tape covers three CAISO trading hubs. A site on another node gets HOLD, not a guess.</li>
          <li><b>One pinned miner per paid intent.</b> The BTC price and hashprice each come from one miner, chosen from a small probe. If it fails, the public value is used and labelled.</li>
          <li><b>No backtest, no customers.</b> There is no measured saving and no adoption to report; the figures with the sample fleet are example arithmetic.</li>
          <li><b>It does not control hardware.</b> Hushrate reports RUN, CURTAIL or HOLD; acting on it is yours.</li>
          <li><b>Not advice.</b> This is a decision aid, not financial advice, and it ignores ramp, restart and contract costs.</li>
        </ul>

        <h2 id="mainnet">Path to mainnet (not live)</h2>
        <p><b>Hushrate is NOT live on mainnet.</b> Every payment recorded here is Ethereum Sepolia test USDC. Telegraph's published documentation lists testnet addresses only, so this repository contains no mainnet addresses and none were invented.</p>
        <MainnetReadiness />

        <h3>What differs between Sepolia and mainnet</h3>
        <div className="scroll">
          <table>
            <thead><tr><th>Area</th><th>Sepolia today</th><th>Mainnet</th></tr></thead>
            <tbody>
              <tr><td>Network entry</td><td>Complete, enabled, the active network</td><td>In the file but empty and disabled on purpose; every value must come from Telegraph</td></tr>
              <tr><td>Asset</td><td>Two allow-listed test USDC tokens</td><td>Unknown: none is documented, and none is guessed. Real USDC, pinned with its payee, once published</td></tr>
              <tr><td>Payee</td><td>The Telegraph Diamond, pinned per asset</td><td>Unknown until Telegraph publishes it; pinned exactly, like Sepolia</td></tr>
              <tr><td>Rails</td><td>Escrow is the only option offered on Sepolia as of 2026-11-22; exact is no longer offered there</td><td>Unknown which rails a mainnet node offers; the same order applies: escrow, then exact, then labelled public values</td></tr>
              <tr><td>Caps</td><td>3 cents per payment, 3 paid calls per run, 0.20 USDC balance floor</td><td>Set explicitly (nothing is defaulted) and re-checked against real prices</td></tr>
              <tr><td>Billing proof</td><td>An epoch lasts 1 hour: a call's billing record appears within about an hour</td><td>Documented as 24 hours: expect a billing record about a day later; the check stays pending until then</td></tr>
              <tr><td>Failures</td><td>A refused asset, payee, network or amount stops the run loudly and records labelled public values</td><td>Identical. Signing also needs an explicit acknowledgement that mainnet uses real money</td></tr>
              <tr><td>Web app</td><td>Links, RPC and node follow the active config</td><td>Same, but the explanatory text still says Sepolia and must be reviewed</td></tr>
            </tbody>
          </table>
        </div>

        <h3>Cost and risk</h3>
        <p>Price today is $0.01 per call on the testnet. Telegraph documents that a mainnet price can be higher: the floor is multiplied by a demand tier (1x up to 10x). Hushrate refuses any payment above its 3-cent cap, so a price above that stops the run instead of being paid.</p>
        <div className="scroll">
          <table>
            <thead><tr><th>Item</th><th>If run hourly (paused now)</th></tr></thead>
            <tbody>
              <tr><td>Per run (2 paid calls at $0.01)</td><td className="mono">$0.02</td></tr>
              <tr><td>Per day (24 runs)</td><td className="mono">$0.48</td></tr>
              <tr><td>Per 30 days</td><td className="mono">$14.40</td></tr>
              <tr><td>Hard ceiling if every cap were reached (3 calls of 3 cents per run)</td><td className="mono">$0.09 per run, $2.16 per day, $64.80 per 30 days</td></tr>
              <tr><td>Escrow deposit sized for 7 days / 30 days</td><td className="mono">$3.36 / $14.40, plus gas for two transactions (approve and deposit) paid in ETH, amount unknown</td></tr>
            </tbody>
          </table>
        </div>
        <div className="scroll">
          <table>
            <thead><tr><th>If this happens</th><th>Hushrate does</th></tr></thead>
            <tbody>
              <tr><td>The asset, payee or network changes</td><td>Refuses before signing, names what was asked for, records labelled public values and shows the paid-data-paused banner. A person updates the config after checking Telegraph's documentation.</td></tr>
              <tr><td>A price above 3 cents, or an amount that differs from the quote</td><td>Refuses, nothing is signed.</td></tr>
              <tr><td>The facilitator or the node is down or slow</td><td>The escrow rail does not use the facilitator. If a call fails it is not billed and the hour falls back to labelled public values; an unreadable escrow balance never leads to a payment.</td></tr>
              <tr><td>The escrow runs low or empty</td><td>A note below 0.20 USDC; at less than the cost of a run it stops paying and says so.</td></tr>
              <tr><td>A second purchase in the same hour</td><td>Blocked per intent by the same-hour guard under both rails.</td></tr>
            </tbody>
          </table>
        </div>
        <p><b>Kill switch.</b> Stop whatever schedules the agent, remove the wallet key from the machine that runs it, set the active network back to Sepolia, and ask the escrow for a withdrawal (a two-step process on the Telegraph Diamond; on the testnet the wait is about 15 minutes, on mainnet it is not documented). <b>Top-up:</b> deposit again with the funding script, which is pinned in code to the network it was written for and needs a deliberate edit for any other. <b>Keys:</b> a dedicated low-balance wallet used for this agent only and never reused; the dry run has no key at all.</p>
        <p><b>Not proven yet:</b> that a mainnet node exists, what it charges, which miners serve it, how escrow withdrawal and billing behave there, and the mainnet gas cost of funding. Nothing here has run on mainnet, and no mainnet money, key or address is in this repository.</p>

        <p>Today's network and payment assets (in <code>config/networks.json</code>). Telegraph changed the asset it asks for on 2026-11-17 and may again, so Hushrate pays from an explicit allow-list of two assets, each with a pinned payee (today the same one), and pays whichever the node's 402 asks for:</p>
        <div className="scroll">
          <table>
            <thead><tr><th>Asset</th><th>Payee (pinned)</th><th>Status</th></tr></thead>
            <tbody>
              <tr><td className="mono">Circle test USDC 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 (6 decimals)</td><td className="mono">0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b</td><td>asked for since 2026-11-17</td></tr>
              <tr><td className="mono">Previous test USDC 0xcc194e1a843B658526D0D5C431f670028582Ae17 (6 decimals)</td><td className="mono">0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b</td><td>asked for until 07:00 UTC and again from about 16:00 UTC on 2026-11-17, now to the new payee</td></tr>
              <tr><td>Network, caps</td><td className="mono" colSpan={2}>Ethereum Sepolia (testnet) eip155:11155111 · 30000 units (3 cents) per payment · 3 paid calls per run</td></tr>
            </tbody>
          </table>
        </div>
        <p>Before any miner is called the agent reads the node's payment terms for free. An asset or payee off the allow-list is refused with a reason that names the asset and network asked for; an allowed asset the wallet cannot pay for is skipped as "unfunded for" that asset, with labelled public values instead.</p>
        <p>What exists in code: network settings live in <code>config/networks.json</code>. <code>sepolia</code> is the active network. A <code>mainnet</code> entry exists but is <b>disabled</b>, with every value set to null on purpose. The loader (<code>agent/src/network.ts</code>) refuses to run a non-testnet network unless all three hold: it is switched on in the file, every address, node, limit and RPC value is filled in explicitly (nothing is defaulted), and the environment carries <code>HUSHRATE_MAINNET_ENABLE=I_UNDERSTAND_THIS_USES_REAL_MONEY</code>. Tests cover each refusal. The mint script refuses to run on any non-testnet network.</p>
        <p>Checklist before anyone flips it:</p>
        <ol>
          <li><b>Addresses from Telegraph.</b> The mainnet node URL, the settlement asset address, the payee and the chain's CAIP-2 id, from Telegraph's own documentation or team, never from this repo or a guess.</li>
          <li><b>A real USDC budget and caps.</b> Set a small total budget, <code>max_amount_per_payment</code> and <code>max_paid_calls_per_run</code> in the config, and a <code>min_balance_units</code> floor. Recompute the cost table at real prices.</li>
          <li><b>Key custody.</b> A dedicated low-balance hot wallet used for this agent only. A repository secret is acceptable for a testnet key, not long term for a funded one: move to a secrets manager, a short-lived signing service or a smart wallet with a spending limit.</li>
          <li><b>Alerts.</b> A notification when scheduled runs stop (the Settings page shows the last successful run) and when the balance falls near the floor, so a stalled agent does not silently serve stale data.</li>
          <li><b>Re-verify everything.</b> Re-run the miner probes on mainnet (miner ids and scores differ per network), re-check the acceptance tolerances, re-test the same-hour and duplicate-payment guards with real settlement, confirm what happens to a payment whose request fails upstream, and re-read Telegraph's terms for production use.</li>
          <li><b>Scope the claims.</b> Until all of the above is done and checked, keep the site labelled testnet only.</li>
        </ol>
        <p>The same list is in the repository as <code>docs/mainnet.md</code>.</p>

        <h2 id="mcp">MCP setup</h2>
        <p>The MCP server reads the published JSON on this site, so it needs no key and no wallet. Build it once, then point your MCP client at it.</p>
        <pre><code>{`npm install
npm run build -w packages/mcp`}</code></pre>
        <p>Add it to your client's config (for example Claude Desktop's <code>claude_desktop_config.json</code>), using the real absolute path:</p>
        <pre><code>{mcpConfig}</code></pre>
        <ul>
          <li><code>hushrate_market</code>: the latest market tape.</li>
          <li><code>hushrate_decide</code>: give it a site (load MW, efficiency J/TH, power adder, node, minimum margin) and it returns RUN, CURTAIL or HOLD with the breakeven price.</li>
          <li><code>hushrate_receipts</code>: the ledger of paid requests with receipt and transaction hashes.</li>
        </ul>
        <p>Set <code>HUSHRATE_DATA_URL</code> to read from a different copy of the data folder.</p>
      </article>
    </>
  );
}
