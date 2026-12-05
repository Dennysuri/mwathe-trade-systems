# Unified Trading Intelligence Specification

Status: engineering specification; not a claim that the capabilities below are already implemented or validated.

This specification covers all four independent systems: **Analysis Tool**, **Automated Bot**, **AutoD AI**, and **Denny Bots**. Shared infrastructure is allowed; shared identity or forced identical strategy is not.

## 1. Non-negotiable system boundaries

### Analysis Tool
- Continuously subscribe to and maintain live state for all 13 configured volatility indices simultaneously.
- Evaluate every supported contract family and subtype, subject to the user's selected profile when the UI is in profile-restricted mode.
- Remain a standalone analysis service even when Denny Bots is disconnected.
- Publish a signal only when the exact market, contract type, subtype, option, barrier/strike, duration, and source-tick version are explicit and valid.
- In connected Denny mode, Analysis Tool controls when Denny may enter; Denny retains its local stake, target, stop-loss, and martingale settings as already specified.

### Automated Bot
- Independently discover opportunities across the configured market universe and execute only the contract family, subtype, option, timeframe unit, and value selected by the user.
- A research or adaptive timing layer must never silently replace an explicit user timeframe or barrier.

### AutoD AI
- Independently discover the opportunity first, then choose the market, contract family, subtype, option, and valid duration.
- No manual market selector. Do not scan one market to completion before beginning another; maintain concurrent market state and rank opportunities globally.

### Denny Bots
- Standalone: use the user's selected market and Denny parameters.
- Connected: follow qualified Analysis Tool signals while preserving local stake, target profit, stop-loss, and martingale. Analysis Tool Start/Stop controls new entries in connected mode; open contracts remain monitored to settlement.

## 2. Contract taxonomy and settlement-aware intelligence

The labels below are product/UI concepts. The authoritative runtime contract is the exact contract returned by Deriv's `contracts_for` for the selected underlying and the accepted proposal. Never assume every contract is available on every symbol/account.

### A. Digital options

#### Digits — Matches / Differs
- Deriv API contract types: `DIGITMATCH` / `DIGITDIFF`.
- Required option parameter: predicted last digit (0–9), passed as the barrier.
- Settlement: Matches wins when the final tick's last digit equals the prediction; Differs wins when it does not.
- Model: per-market, per-pip-precision last-digit distribution; conditional digit transitions; regime-conditioned distribution; calibration and drift tests. Preserve exact pip precision when extracting the last digit.
- Important mathematical constraint: for the same market, expiry, and chosen digit, Matches and Differs are complements. If the selected digit occurs with probability (p), Matches has probability (p) and Differs (1-p). A 90% Differs rate therefore corresponds to about 10% Matches for that same digit and sample. They cannot both be 90% on the same outcomes. To make Matches competitive, the system must identify a genuinely predictive digit or a different validated market/horizon—not reverse the label or fabricate a probability.
- Do not infer a 90% probability from a high raw Differs frequency. Compare with its 90% theoretical baseline and validate payout-aware expected value.

#### Digits — Even / Odd
- API contract types: `DIGITEVEN` / `DIGITODD`.
- Settlement: final digit is in {0,2,4,6,8} or {1,3,5,7,9}.
- Model: precision-correct digit extraction, parity frequency and conditional transitions, market/regime stability, independent holdout calibration. The nominal baseline is 50/50 only as a reference, not a guarantee of live distribution.
- Evaluate Even and Odd separately; do not assume one side is favoured by a recent streak.

#### Digits — Over / Under
- API contract types: `DIGITOVER` / `DIGITUNDER`.
- Required option parameter: barrier digit 0–9.
- Settlement: Over means strictly greater than the barrier; Under means strictly less. Equality is not a win.
- Model every barrier separately. The theoretical digit-count baselines differ by barrier: Over (=(9-b)/10), Under (=b/10), with the equality digit excluded. Compare observed results with the correct barrier-specific baseline and the quoted payout.
- Never collapse all Over barriers or all Under barriers into one strategy.

### B. Ups & Downs

#### Rise / Fall
- API contract family commonly represented by `CALL` / `PUT` or the available `UPORDOWN` contract, depending on the exact product/underlying contract returned by Deriv.
- Settlement: compare final spot with entry spot; equality treatment must follow the returned contract specification.
- Model: multi-horizon direction, trend persistence, acceleration/deceleration, realized volatility, jump risk, entry-to-expiry path, and regime-conditioned directional calibration.
- Duration is part of the model key. A 5-tick forecast is not interchangeable with a 30-second forecast.

#### Higher / Lower
- API contract types: `HIGHER` / `LOWER`.
- Required option parameter: exact relative/absolute barrier supported by that underlying and duration.
- Settlement: final spot relative to the target barrier.
- Model: probability of finishing beyond the strike, barrier distance normalized by volatility, drift, time-to-expiry, gap/jump risk, and quote-derived break-even probability.
- Validate barrier sign and units. For short-duration contracts Deriv may require relative barriers; Synthetic Indices may support both relative and absolute barriers. Follow the actual proposal contract.

### C. Touch / No Touch
- API contract types: `ONETOUCH` / `NOTOUCH`.
- Required parameter: barrier and direction/distance.
- Settlement: path-dependent—whether price touches the barrier at any point before expiry, not merely where it finishes.
- Model: first-passage / touch hazard, barrier distance in volatility units, drift, volatility clustering, jumps, and remaining duration.
- A final-price directional model is insufficient. Touch and No Touch must use path-risk models and exact barrier semantics.

### D. In / Out (Ends Between / Ends Outside)
- Use the exact available range contract from `contracts_for` (commonly range/expiry-range family); confirm the contract type and barrier ordering from Deriv rather than hard-coding a guess.
- Required parameters: low and high barriers.
- Settlement: Ends Between requires final spot strictly inside both barriers; Ends Outside requires final spot strictly outside either boundary. Equality at a boundary is not a win under the published explanation.
- Model: terminal-price distribution, two-barrier distance, volatility/time scaling, asymmetric tails, and boundary equality. This is not the same as Touch/No Touch: the path may cross a barrier and finish inside.

### E. Asians
- API contract types: `ASIANU` / `ASIAND`.
- Settlement: compare final tick with the average spot over the contract period; equality is not a win.
- Model: running average, final-minus-average distribution, path dependence, tick sampling, volatility and trend. A simple Rise/Fall predictor is not sufficient.

### F. Only Ups / Only Downs
- API contract types may appear as `RUNHIGH` / `RUNLOW`; availability must be confirmed for each symbol.
- These are path/sequence contracts, not ordinary Rise/Fall. Model consecutive movement requirements and the contract's precise settlement rules from the offered contract description. Do not route them through the Rise/Fall model.

### G. Reset Call / Reset Put
- API contract types: `RESETCALL` / `RESETPUT`.
- Path-dependent: price may reset the reference level according to contract rules. Model reset events, reset level, remaining path and final settlement. Never approximate as ordinary Call/Put.

### H. High / Low Ticks and Lookbacks
- API contract types include `TICKHIGH` / `TICKLOW`; lookback contracts use the exact offered type and proposal parameters.
- High/Low Ticks require a selected tick or forecast of the highest/lowest tick in the defined interval. Model the distribution of the maximum/minimum and selected-tick timing, not only endpoint direction.
- Lookbacks depend on extrema over the contract path and may require multiplier/payout-per-point parameters. Use a path-extrema model and actual proposal fields.

### I. Accumulators
- API contract type: `ACCU`.
- Required parameters: growth rate, accepted range/limits, duration/tick limit, and any supported close conditions.
- Deriv describes 1–5% growth rates; higher growth narrows the allowed price range. A breach/touch can terminate the contract and lose the stake; maximum payout/tick rules also matter.
- Model: probability of remaining within the evolving range at every tick, conditional survival, clustered volatility, jumps, and expected accumulated payout. A sideways-market classifier alone is not enough.

### J. Vanilla options
- API contract types: `VANILLALONGCALL` / `VANILLALONGPUT`.
- Required parameters: strike, fixed expiry, stake/premium and quote terms.
- Model: terminal distribution, implied/realized volatility, strike moneyness, time to expiry, skew/tail risk, and payout. Do not claim full option Greeks or fair value without the required quote inputs.
- Respect the distinction between vanilla entry spot and digital/multiplier/accumulator entry spot.

### K. Turbo options
- API contract types: `TURBOSLONG` / `TURBOSSHORT`.
- Required parameters: barrier, duration/expiry, and payout-per-point if required by the proposal.
- Model: probability of remaining on the valid side of the barrier over the full path, barrier distance, volatility/jump hazard, and payoff gradient. Not merely directional momentum.

### L. Multipliers
- API contract types: `MULTUP` / `MULTDOWN`.
- Required parameters: multiplier, stake, cancellation duration/terms, and limit orders where supported.
- Model: expected directional return, volatility, adverse excursion, stop-out probability, commission, slippage, and take-profit/stop-loss/cancellation mechanics.
- Risk is capped at stake according to product terms, but amplified exposure and commission make simple win-rate comparisons misleading.

## 3. One parameter contract, no silent overrides

For every proposed trade, construct an immutable normalized contract profile:
- system identity and session ID;
- account identity/generation;
- symbol and market precision;
- trade family, subtype, option and exact Deriv contract type;
- barrier, barrier2, predicted digit, strike, growth rate, multiplier, selected tick, or payout-per-point as applicable;
- timeframe unit and value, or explicit Auto policy for systems that support it;
- stake basis, amount, currency, and risk controls;
- source tick timestamp/version and signal creation time.

Every model, proposal builder, execution gate, settlement recorder and report must consume the same normalized profile. If a parameter is not applicable, mark it not-applicable; never silently reuse a stale value from another contract. User-selected values are hard constraints. Auto is a deliberate policy only where the product/system defines it.

The live Deriv `contracts_for` response and the proposal response are authoritative for availability and quote terms. Reject unsupported combinations before purchase. Do not infer support from a UI dropdown or a generic contract enum list.

## 4. Equal-speed requirement across trade types

"Equal speed" means:
1. All 13 market feeds are maintained concurrently, not serially.
2. Every supported contract model receives the same current tick stream and timestamped feature snapshot.
3. Fast, deterministic feature extraction and candidate ranking run on every relevant tick/update.
4. More expensive model validation runs asynchronously and cannot block the fast path.
5. Every candidate has the same bounded freshness/quote/buy deadline budget, adjusted only where the contract's actual API flow requires it.
6. A stale signal is recomputed; it is never bought merely to preserve speed.
7. One slow contract family cannot starve other markets or systems.

It does **not** mean every model must execute the same number of calculations or force a trade at the same time. Different contract families need different settlement models. Speed is a latency/service-level target; quality is measured separately by calibration and realized performance.

## 5. Evidence, calibration, and the 90% objective

- A setup score is a ranking index, never a win probability.
- A probability may be displayed only after out-of-sample calibration for the exact market + contract type + subtype + option/barrier + duration + model version.
- Track Brier score, log loss, calibration error, confidence intervals, sample size, expected value, realized net P/L, payout ratio, drawdown and slippage.
- Use time-ordered train/validation/test splits and walk-forward evaluation. Do not randomly shuffle adjacent ticks across splits; that leaks near-identical market conditions.
- Use a minimum evidence policy that scales with the event's base rate and uncertainty. Rare Matches outcomes need much more data than a 90%-baseline Differs outcome to establish an edge. A small number of wins is not proof.
- Use independent holdout periods and paper/shadow execution before enabling real-money execution for a model version.
- 90%+ is an aspiration/acceptance target for a specifically defined configuration, not a universal promise. A strategy must be allowed to say "no qualified opportunity."
- Win rate alone is not success. For net win payout (r) per unit stake and loss (1), break-even win probability is (1/(1+r)), before fees/slippage. Require conservative expected value above zero.
- Compare strategies on risk-adjusted net results, not equal raw win rates. Matches may win less often but pay more; Differs may win more often but pay less.

## 6. Learning and model architecture

Use layered models rather than an LLM in the tick-to-order path:
- **Fast path:** tick validation, market state, feature windows, volatility/regime, contract-specific probability inference and candidate ranking.
- **Specialist models:** separate estimators for digits, terminal direction/barriers, first-passage, ranges, averages, extrema, accumulators, vanilla, turbo and multiplier payoffs.
- **Calibration layer:** maps raw model output to empirical probabilities per exact configuration and tracks uncertainty.
- **Online learning:** update from settled trades and all observed non-traded outcomes; use shadow predictions so learning is not biased only by executed trades.
- **Regime/drift monitor:** detect when model calibration degrades and downgrade/disable the affected model version until revalidated.
- **Reasoning layer:** slower AI analysis can explain evidence, compare hypotheses and propose research; it cannot delay or override the deterministic execution gate.

No model is permitted to learn from a trade's future settlement before its prediction timestamp. Record immutable prediction snapshots to prevent leakage.

## 7. Market integrity and execution controls

Detect anomalies, not unverifiable intent. Monitor stale/missing/out-of-order ticks, timestamp gaps, duplicate ticks, abnormal tick-rate changes, extreme jumps, distribution shifts, quote/proposal changes, rejection rates, latency and slippage. If the feed or quote is suspicious, mark the signal invalid and wait for fresh evidence; do not label the cause "manipulation" without proof.

Use idempotent order intents, one active execution lease per system/session/account, duplicate-buy protection, proposal expiry checks, open-contract reconciliation, reconnect/resubscribe, durable settlement records and account-generation checks.

## 8. Continuous operation and persistence

A browser tab must not own the only copy of a trading session. Separate the dashboard from the durable execution/session service. Persist session state, account generation, open contracts, subscriptions to restore, trade ledger, recovery state, model versions, prediction snapshots and audit events. On reconnect, reconcile with Deriv before resuming; never blindly replay a buy.

Use heartbeat/lease renewal, bounded reconnect backoff, resubscription, tick-gap detection, process restart recovery, and graceful shutdown. Select a hosting primitive that explicitly supports the required long-lived WebSocket/session workload; ordinary request handlers or a service worker alone are not a substitute for a durable worker. Validate current platform limits before choosing deployment topology.

## 9. Recovery and account risk

- Use actual settled profit/loss, not inferred quote returns.
- Keep the cumulative deficit ledger and configured martingale progression consistent across contract families.
- Apply configured stake, balance, target, stop-loss, trade-count and any user-defined caps before every buy.
- Recovery must not turn an uncalibrated setup into a tradable one or override a failed signal gate.
- Calculate stake from the configured progression and current risk budget; do not use an arbitrary hard-coded cap or unbounded loss-chasing.
- A partial win does not clear recovery unless the ledger proves the configured recovery objective is met.
- Show trades, wins/losses and P/L from the same settled-contract ledger.

## 10. Release acceptance matrix

For each of the four systems and every supported contract configuration:
1. UI parameters normalize into the exact profile and survive start/reconnect.
2. `contracts_for` confirms availability for the selected symbol/account.
3. Proposal request fields match the profile exactly.
4. Settlement evaluator matches Deriv's documented rules, including strict/equality boundary cases.
5. Backtest uses time-ordered data and no future leakage.
6. Probability calibration and confidence intervals are reported only when supported.
7. Proposal latency, buy latency, tick age and missed-entry rate are measured.
8. Duplicate buy, reconnect, account switch, browser close, worker restart and open-contract recovery are tested.
9. All trade families are exercised in DEMO, not only Digits or Rise/Fall.
10. Recovery, target, stop-loss and balance accounting reconcile exactly with Deriv settlements.

Production release requires passing automated tests, extended DEMO soak tests, restart/reconnect tests and account reconciliation. A passing build alone is not proof of continuous execution or a 90% win rate.
