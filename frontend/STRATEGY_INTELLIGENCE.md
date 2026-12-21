# Strategy Intelligence: implementation and validation plan

## Scope in this change
- Adds a shared contract-specific research engine for digit, directional, barrier, accumulator, vanilla, multiplier and turbo contract families.
- Runs the applicable strategy evaluators concurrently with `Promise.all`.
- Reports sample sizes, baseline comparisons, Wilson intervals, conditional digit transitions, momentum, mean-reversion context, volatility regime and contract-specific risk diagnostics.
- Adds payout-adjusted expected-value and entry freshness helpers.
- Analysis Tool scans fresh markets concurrently and publishes research diagnostics rather than forwarding an uncalibrated heuristic as an executable signal.

## Important safety boundary
All strategies are marked `research-only` and `calibrated: false`. The engine intentionally returns `tradable: false`. It does not claim an edge, train a machine-learning model, guarantee profitability, or place orders. A model may be promoted only after a versioned, unseen-outcome validation process demonstrates calibrated probabilities and positive payout-adjusted expected value after costs.

## Contract-specific requirements
- Digits: Over/Under, Matches/Differs and Even/Odd each compare observed outcomes with their contract baseline. Conditional transitions and distribution drift are diagnostics, not proof of predictability.
- Rise/Fall: directional return forecasts must be calibrated at the selected expiry horizon.
- Higher/Lower: the actual barrier distance and expiry distribution are required.
- Touch/No Touch: first-passage / barrier-survival modelling is required; terminal direction alone is insufficient.
- Turbos: exact contract knock-out and barrier terms are required.
- Accumulators: growth rate, permitted range and tick-by-tick breach rules are required.
- Vanillas: option quotes, expiry and volatility inputs are required before Greeks or fair value can be estimated.
- Multipliers: leverage, stop, take-profit and cancellation terms are required for exposure modelling.

## Parallelism and latency
Market snapshots are shared by the strategy evaluators; evaluators do not open their own market-data sockets. A single scan uses concurrent Promise jobs, with a guard against overlapping scan cycles. Entry freshness must be checked again immediately before a buy request. Tick-duration contracts must not be treated as wall-clock expiry timers.

## Validation gates before live strategy promotion
1. Replay historical data with strictly chronological train/validation/test partitions.
2. Use walk-forward validation and purge overlapping labels where applicable.
3. Compare each model with the theoretical contract baseline and simple benchmark.
4. Calibrate probability estimates and report confidence intervals.
5. Compute expected value using actual proposal payouts, stake basis and loss exposure.
6. Test each market, subtype, option and duration independently.
7. Run demo-only forward tests and record entry latency, stale-signal rejection, quote latency, buy confirmation and settlement.
8. Keep strategy disabled if sample size, calibration, stability or payout-aware expected value fails.

## Test command
Run `npm test` from `frontend`.


## Combined document-derived evidence layer

The shared price-analysis path now also reports:
- EMA 20/50 alignment and crossover context;
- a range-breakout confirmation requiring two consecutive observed prices beyond the prior 30-observation range plus a volatility-scaled buffer;
- swing-pivot reversal watches for double tops and double bottoms, explicitly marked unconfirmed until a directional breakout occurs.

For directional contract families, EMA alignment and confirmed breakouts contribute to the relative setup-ranking index; conflicting EMA/breakout evidence reduces that index. These values remain research diagnostics, not calibrated win probabilities. For Digits, the same price-structure metrics are shown as context only and do not alter the digit-specific statistical candidate or its theoretical baseline.

Denny Bots' standalone mode now calls the same deterministic strategy ensemble as Automated Bot, AutoD AI and Analysis Tool instead of its separate conditional-digit and short momentum heuristics. Denny's connected mode continues to consume Analysis Tool signals and retains its own execution/risk settings.

## Data and contract limitations

- The current market feed is tick-price based. It does not provide a completed OHLC candle series to these evaluators, so candle-specific patterns (Doji, Harami, Hammer, Engulfing, Dark Cloud/Piercing, Shooting Star) are not claimed as implemented. A candle-data source and timeframe-aligned OHLC aggregation are required before those can be evaluated faithfully.
- Swing-pivot pattern recognition is a conservative tick-series approximation for double-top/double-bottom watch conditions, not a full implementation of every listed pattern (head-and-shoulders, triangles, wedges, flags, pennants, gaps and cup-and-handle).
- Touch/No Touch, Accumulators, Vanillas, Multipliers and Turbos still require exact contract terms and contract-specific path/valuation models. EMA or a chart pattern alone cannot validate their payout or barrier survival.
- The CBOE VIX / S&P 500 inverse-correlation rule and CFTC positioning are not applied to Deriv synthetic volatility indices. Those instruments are different markets; only the general regime-analysis concept is adapted.

These diagnostics are integrated into the common analysis service, but execution and risk logic remain system-specific. Every trade family and option still requires its own quote, payout, duration, contract-availability and forward-outcome validation before any strategy should be promoted to live use.
