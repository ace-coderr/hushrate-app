# Status

As of 26 November 2026:

- The original Hushrate repository was disabled by GitHub Staff.
- An appeal is open (ticket #5058405).
- This repository is a **read-only snapshot** of the project, published so it can be reviewed. It was created from the working files, without the old git history and without any workflow or scheduled job.
- **The agent is paused.** Automation is off while GitHub reviews the original repository. Nothing runs on a schedule. The last scheduled run was 2026-11-23 14:17 UTC.
- The recorded tapes, receipts, ledger and billing results in `data/` are kept as they were. The only change to them is that `data/status.json` now says the agent is paused. A few billing checks were still pending when the agent stopped and are shown as pending; each escrow receipt links to Telegraph's own billing-proof URL, where it can be checked.

As of 2 December 2026:

- **Power leg (testnet).** Seven decisions were started **by hand** on 2 Dec 2026 (three runs and four failure cases) with a third paid call, the ERCOT real-time power price. They are described in [power-leg.md](power-leg.md). The agent itself stays paused: no schedule, no workflow, nothing runs by itself.
- Each decision costs **$0.03** when its three receipts are all bought and **$0.01** for another interval in the same UTC hour; the node answered the ERCOT calls in a median of 0.93 s and a whole decision command took a median of 18.7 s. Limits: 3 cents per payment, 3 paid calls per run, one hashprice and one BTC purchase per UTC hour, one power purchase per interval.
- **No real energy was dispatched.** A decision is a recommendation; nothing was curtailed or started. Everything is Ethereum Sepolia test USDC.
- The node renumbered its miners on 2 Dec 2026; the pinned miners are now 4859 (hashprice), 5406 (BTC price) and 6022 (ERCOT). See power-leg.md.
