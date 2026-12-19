import { getContractPerformance } from './contractOutcomeIntelligence.js';

/**
 * Mwathe Strategy Intelligence
 * Deterministic research evaluators only: this module never places orders and
 * never labels an uncalibrated score as a win probability.
 */

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const variance = xs => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1);
};
const stdev = xs => Math.sqrt(variance(xs));
const digitOf = (value, pipSize) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return NaN;
  const precision = Number(pipSize);
  const s = Number.isInteger(precision) && precision >= 0 && precision <= 10
    ? numeric.toFixed(precision) : String(value);
  const decimals = s.includes('.') ? s.split('.')[1] : '';
  return Number((decimals || s).slice(-1));
};
const wilson = (successes, n, z = 1.96) => {
  if (!n) return { lower: 0, upper: 1 };
  const p = successes / n, z2 = z * z, den = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / den;
  const margin = z * Math.sqrt((p * (1 - p) / n) + z2 / (4 * n * n)) / den;
  return { lower: clamp(center - margin, 0, 1), upper: clamp(center + margin, 0, 1) };
};
const result = (name, family, sampleSize, metrics, notes = []) => ({
  name, family, sampleSize, metrics, notes, status: 'research-only',
  calibrated: false
});

function digitStrategies(prices, config) {
  const digits = prices.map(value => digitOf(value, config.pipSize)).filter(d => Number.isInteger(d) && d >= 0 && d <= 9);
  const target = Number(config.predictedDigit);
  const sub = config.subTradeType;
  const opts = sub === 'Over/Under' ? ['Over', 'Under']
    : sub === 'Matches/Differs' ? ['Matches', 'Differs'] : ['Even', 'Odd'];

  // Choose the candidate using only the earlier 75% of the window. The final
  // 25% is held out and must independently confirm the same fixed contract.
  const splitIndex = Math.floor(digits.length * 0.75);
  const trainingDigits = digits.slice(0, splitIndex);
  const holdoutDigits = digits.slice(splitIndex);
  const base = option => sub === 'Over/Under'
    ? (option === 'Over' ? (9 - target) / 10 : target / 10)
    : sub === 'Matches/Differs' ? (option === 'Matches' ? 0.1 : 0.9) : 0.5;
  const eventMatches = (digit, option) => sub === 'Over/Under'
    ? (option === 'Over' ? digit > target : digit < target)
    : sub === 'Matches/Differs'
      ? (option === 'Matches' ? digit === target : digit !== target)
      : option === 'Even' ? digit % 2 === 0 : digit % 2 === 1;

  const frequency = opts.map(option => {
    const hits = trainingDigits.filter(d => eventMatches(d, option)).length;
    const interval = wilson(hits, trainingDigits.length);
    const observed = trainingDigits.length ? hits / trainingDigits.length : 0;
    return { option, observed, baseline: base(option), lower: interval.lower, upper: interval.upper,
      edge: observed - base(option) };
  });
  const holdout = opts.map(option => {
    const hits = holdoutDigits.filter(d => eventMatches(d, option)).length;
    const interval = wilson(hits, holdoutDigits.length);
    const observed = holdoutDigits.length ? hits / holdoutDigits.length : 0;
    return { option, observed, baseline: base(option), lower: interval.lower, upper: interval.upper,
      edge: observed - base(option), observations: holdoutDigits.length };
  });

  // Conditional transitions are retained as diagnostics, not treated as
  // independent authorization evidence.
  const latest = trainingDigits.at(-1);
  const transitionDigits = [];
  for (let i = 0; i < trainingDigits.length - 1; i++) {
    if (trainingDigits[i] === latest) transitionDigits.push(trainingDigits[i + 1]);
  }
  const conditional = opts.map(option => {
    const hits = transitionDigits.filter(d => eventMatches(d, option)).length;
    const interval = wilson(hits, transitionDigits.length);
    return { option, observed: transitionDigits.length ? hits / transitionDigits.length : 0,
      baseline: base(option), lower: interval.lower, upper: interval.upper,
      observations: transitionDigits.length };
  });

  const recentDigits = trainingDigits.slice(-50);
  const olderDigits = trainingDigits.slice(-100, -50);
  const stability = opts.map(option => {
    const recentObserved = recentDigits.filter(d => eventMatches(d, option)).length / Math.max(1, recentDigits.length);
    const olderObserved = olderDigits.filter(d => eventMatches(d, option)).length / Math.max(1, olderDigits.length);
    return { option, recentObserved, olderObserved, drift: Math.abs(recentObserved - olderObserved) };
  });
  return [
    result('Training digit frequency / Wilson confidence interval', 'digit-distribution', trainingDigits.length,
      { options: frequency }, ['Candidate selection uses only the earlier chronological training window.']),
    result('Chronological held-out digit validation', 'digit-holdout', holdoutDigits.length,
      { options: holdout }, ['The later holdout is not used to choose the candidate; it must confirm the selected contract.']),
    result('Conditional last-digit transition test', 'digit-transition', transitionDigits.length,
      { conditioningDigit: latest, options: conditional }, ['Exploratory evidence only; never treated as independent win-probability evidence.']),
    result('Training distribution stability', 'digit-drift', trainingDigits.length,
      { recentWindow: recentDigits.length, olderWindow: olderDigits.length, options: stability },
      ['Large recent-versus-prior drift reduces confidence; a regime change is not itself a directional prediction.'])
  ];
}
function ema(values, period) {
  if (!values.length) return 0;
  const alpha = 2 / (period + 1);
  return values.reduce((value, price, index) => index === 0 ? price : alpha * price + (1 - alpha) * value, 0);
}

function marketStructureStrategies(prices) {
  const sample = prices.slice(-120);
  const deltas = sample.slice(1).map((price, index) => price - sample[index]);
  const atr = mean(deltas.map(Math.abs));
  const ema20 = ema(sample.slice(-Math.min(120, sample.length)), 20);
  const ema50 = ema(sample.slice(-Math.min(180, sample.length)), 50);
  const priorPrices = sample.slice(0, -1).slice(-120);
  const priorEma20 = ema(priorPrices, 20);
  const priorEma50 = ema(priorPrices, 50);
  const last = sample.at(-1);
  const emaDirection = last > ema20 && ema20 > ema50 ? 'up'
    : last < ema20 && ema20 < ema50 ? 'down' : 'mixed';
  const cross = priorEma20 <= priorEma50 && ema20 > ema50 ? 'bullish'
    : priorEma20 >= priorEma50 && ema20 < ema50 ? 'bearish' : 'none';

  const priorRange = sample.slice(-32, -2);
  const priorHigh = priorRange.length ? Math.max(...priorRange) : last;
  const priorLow = priorRange.length ? Math.min(...priorRange) : last;
  const buffer = Math.max(atr * 0.15, Number.EPSILON);
  const lastTwo = sample.slice(-2);
  const breakout = lastTwo.length === 2 && lastTwo.every(value => value > priorHigh + buffer) ? 'up'
    : lastTwo.length === 2 && lastTwo.every(value => value < priorLow - buffer) ? 'down' : 'none';

  const pivots = [];
  for (let i = Math.max(2, sample.length - 60); i < sample.length - 2; i++) {
    const before = sample.slice(i - 2, i), after = sample.slice(i + 1, i + 3);
    if (before.every(v => sample[i] > v) && after.every(v => sample[i] >= v)) pivots.push({ type: 'high', value: sample[i], index: i });
    if (before.every(v => sample[i] < v) && after.every(v => sample[i] <= v)) pivots.push({ type: 'low', value: sample[i], index: i });
  }
  const highs = pivots.filter(p => p.type === 'high').slice(-3);
  const lows = pivots.filter(p => p.type === 'low').slice(-3);
  const tolerance = Math.max(atr * 1.5, Math.abs(last) * 0.00001);
  const doubleTop = highs.length >= 2 && Math.abs(highs.at(-1).value - highs.at(-2).value) <= tolerance
    && last < highs.at(-1).value - tolerance * 0.25;
  const doubleBottom = lows.length >= 2 && Math.abs(lows.at(-1).value - lows.at(-2).value) <= tolerance
    && last > lows.at(-1).value + tolerance * 0.25;
  const pattern = doubleTop ? 'double-top-reversal-watch'
    : doubleBottom ? 'double-bottom-reversal-watch' : 'none';
  const patternDirection = doubleTop ? 'down' : doubleBottom ? 'up' : 'none';
  const patternConfirmed = patternDirection === 'up' ? breakout === 'up'
    : patternDirection === 'down' ? breakout === 'down' : false;

  return [
    result('EMA 20/50 trend alignment', 'ema-trend', sample.length,
      { ema20, ema50, last, direction: emaDirection, crossover: cross, aligned: emaDirection !== 'mixed' },
      ['EMA is contextual trend evidence; a crossover alone is not an entry trigger.']),
    result('Confirmed range breakout', 'breakout-confirmation', priorRange.length,
      { direction: breakout, priorHigh, priorLow, confirmationCloses: breakout === 'none' ? 0 : 2, buffer, atr },
      ['Requires two consecutive observed prices beyond the prior range plus a volatility-scaled buffer.']),
    result('Swing structure / reversal patterns', 'chart-pattern', pivots.length,
      { pattern, direction: patternDirection, confirmed: patternConfirmed,
        swingHighs: highs.map(p => p.value), swingLows: lows.map(p => p.value), tolerance },
      ['A detected formation is only a watch condition until a directional breakout confirms it.'])
  ];
}

function priceStrategies(prices, config) {
  const deltas = prices.slice(1).map((p, i) => p - prices[i]).filter(Number.isFinite);
  const fast = deltas.slice(-12), slow = deltas.slice(-48);
  const fastMean = mean(fast), slowMean = mean(slow), vol = stdev(slow);
  const momentum = fastMean - slowMean;
  const upRate = fast.filter(x => x > 0).length / Math.max(1, fast.length);
  const downRate = fast.filter(x => x < 0).length / Math.max(1, fast.length);
  const last = prices.at(-1), high = Math.max(...prices.slice(-30)), low = Math.min(...prices.slice(-30));
  const rangePosition = high === low ? 0.5 : (last - low) / (high - low);
  const direction = momentum > 0 ? 'up' : momentum < 0 ? 'down' : 'flat';
  const trendStrength = Math.abs(slowMean) / Math.max(vol, Number.EPSILON);
  return [
    result('Multi-horizon momentum', 'momentum', deltas.length,
      { direction, fastMean, slowMean, momentum, upRate, downRate, trendStrength }),
    result('Mean-reversion / range position', 'mean-reversion', Math.min(30, prices.length),
      { rangePosition, distanceFromMean: last - mean(prices.slice(-30)), volatility: vol },
      ['Contrarian conditions are hypotheses, not a guaranteed reversal.']),
    result('Volatility and breakout regime', 'volatility-regime', slow.length,
      { volatility: vol, fastVolatility: stdev(fast), rangeHigh: high, rangeLow: low, rangePosition },
      ['Breakout classification requires instrument-specific validation.']),
    result('Change-point / regime stability', 'regime-change', deltas.length,
      { fastVolatility: stdev(fast), slowVolatility: vol, volatilityRatio: vol ? stdev(fast) / vol : null, momentumShift: fastMean - slowMean }),
    ...marketStructureStrategies(prices)
  ];
}

function contractSpecificStrategies(prices, config) {
  const base = priceStrategies(prices, config);
  const deltas = prices.slice(1).map((p, i) => p - prices[i]);
  const vol = stdev(deltas.slice(-50));
  const distance = Number(config.barrierDistance);
  if (config.tradeType === 'Touch & No Touch') {
    return [result(config.option === 'No Touch' ? 'Barrier survival / first-passage risk' : 'First-passage / touch hazard',
      'barrier-path', deltas.length, { volatility: vol, barrierDistance: Number.isFinite(distance) ? distance : null,
        distanceInVolatilityUnits: Number.isFinite(distance) && vol > 0 ? Math.abs(distance) / vol : null },
      ['Requires the actual contract barrier and path distribution; not enough information to estimate calibrated touch probability.']), ...base];
  }
  if (config.tradeType === 'Accumulators') {
    const breaches = deltas.slice(-50).filter(d => Math.abs(d) > vol * 2).length;
    return [result('Range-survival / breach hazard', 'accumulator-survival', deltas.length,
      { volatility: vol, largeMoveCount: breaches, recentRange: Math.max(...prices.slice(-50)) - Math.min(...prices.slice(-50)) },
      ['A proper accumulator model needs contract growth rate, allowed range and tick-by-tick breach rules.']), ...base];
  }
  if (config.tradeType === 'Vanillas') {
    return [result('Option premium and volatility decomposition', 'vanilla-valuation', deltas.length,
      { realisedVolatility: vol, directionalDrift: mean(deltas.slice(-50)), expiryEpoch: config.expiryEpoch ?? null },
      ['Greeks, implied volatility and fair value are omitted unless reliable option quotes and contract terms are supplied.']), ...base];
  }
  if (config.tradeType === 'Multipliers') {
    return [result('Leverage-adjusted directional risk', 'multiplier-risk', deltas.length,
      { volatility: vol, direction: mean(deltas.slice(-20)) >= 0 ? 'up' : 'down', multiplier: Number(config.multiplier || 0) },
      ['Requires actual multiplier, stop-loss and cancellation terms to calculate exposure.']), ...base];
  }
  if (config.tradeType === 'Turbos') {
    return [result('Turbo barrier / knock-out hazard', 'turbo-barrier-risk', deltas.length,
      { volatility: vol, direction: mean(deltas.slice(-20)) >= 0 ? 'up' : 'down', barrierDistance: Number.isFinite(distance) ? distance : null },
      ['Must be matched to the exact Turbo contract specification and knock-out level.']), ...base];
  }
  return base;
}

/**
 * Evaluate applicable strategy families and produce a ranked research candidate.
 * The score is a relative setup-strength index, never a win probability.
 * Candidate discovery is deliberately separate from trade authorization.
 */
function rankOpportunity(strategies, config) {
  const digit = strategies.find(s => s.family === 'digit-distribution');
  if (digit) {
    const options = digit.metrics.options || [];
    const best = config.option && config.option !== 'Both'
      ? options.find(item => item.option === config.option) || null
      : options.reduce((a, b) => !a || (b.lower - b.baseline) > (a.lower - a.baseline) ? b : a, null);
    const transition = strategies.find(s => s.family === 'digit-transition');
    const conditional = transition?.metrics.options?.find(x => x.option === best?.option);
    const holdout = strategies.find(s => s.family === 'digit-holdout')?.metrics.options?.find(x => x.option === best?.option);
    const stability = strategies.find(s => s.family === 'digit-drift')?.metrics.options?.find(x => x.option === best?.option);
    if (!best) return null;
    const conservativeEdge = Number(best.lower) - Number(best.baseline);
    const holdoutConservativeEdge = Number(holdout?.lower) - Number(holdout?.baseline);
    const stabilityDrift = Number(stability?.drift || 0);
    // Both the training lower bound and a separate later holdout must clear the
    // theoretical contract baseline. A high training rate alone is insufficient.
    const score = clamp(50 + Math.max(0, conservativeEdge) * 120
      + Math.max(0, holdoutConservativeEdge) * 120 - stabilityDrift * 80, 0, 94);
    return { option: best.option, score: Math.round(score),
      supportingFamilies: [digit.family, 'digit-holdout', 'digit-drift',
        ...(conditional?.observations >= 30 ? ['digit-transition'] : [])],
      evidence: { observedRate: best.observed, lowerBound: best.lower, baseline: best.baseline,
        conservativeEdge, stabilityDrift, sampleSize: digit.sampleSize,
        holdoutObservedRate: holdout?.observed ?? null,
        holdoutLowerBound: holdout?.lower ?? null,
        holdoutSamples: holdout?.observations ?? 0,
        holdoutConservativeEdge: Number.isFinite(holdoutConservativeEdge) ? holdoutConservativeEdge : null,
        conditionalObservations: conditional?.observations || 0 },
      note: 'Chronological training/holdout validation with Wilson lower bounds; the score is a ranking index, not a win probability.' };
  }
  const momentum = strategies.find(s => s.family === 'momentum')?.metrics;
  const reversion = strategies.find(s => s.family === 'mean-reversion')?.metrics;
  const regime = strategies.find(s => s.family === 'volatility-regime')?.metrics;
  const emaTrend = strategies.find(s => s.family === 'ema-trend')?.metrics;
  const breakout = strategies.find(s => s.family === 'breakout-confirmation')?.metrics;
  const pattern = strategies.find(s => s.family === 'chart-pattern')?.metrics;
  if (!momentum) return null;
  const direction = momentum.direction;
  const directionalAgreement = direction === 'up' ? momentum.upRate : direction === 'down' ? momentum.downRate : 0.5;
  const momentumStrength = Math.abs(momentum.momentum || 0) / Math.max(momentum.volatility || regime?.volatility || 0, Number.EPSILON);
  const rangeExtreme = Math.max(reversion?.rangePosition || 0.5, 1 - (reversion?.rangePosition || 0.5));
  const emaAligned = emaTrend?.direction === direction && direction !== 'flat';
  const emaConflict = emaTrend?.direction !== 'mixed' && direction !== 'flat' && emaTrend?.direction !== direction;
  const breakoutAligned = breakout?.direction === direction && direction !== 'flat';
  const breakoutConflict = breakout?.direction !== 'none' && direction !== 'flat' && breakout?.direction !== direction;
  const patternConfirmed = Boolean(pattern?.confirmed && pattern?.direction === direction);
  const score = clamp(45 + Math.min(22, momentumStrength * 8) + Math.max(0, directionalAgreement - 0.5) * 70
    + Math.max(0, rangeExtreme - 0.8) * 30 + (emaAligned ? 5 : 0) + (breakoutAligned ? 7 : 0)
    + (patternConfirmed ? 4 : 0) - (emaConflict ? 10 : 0) - (breakoutConflict ? 18 : 0), 0, 94);
  let inferredOption;
  if (config.option && config.option !== 'Both') inferredOption = config.option;
  else if (config.tradeType === 'Ups & Downs') {
    inferredOption = config.subTradeType === 'Higher/Lower'
      ? (direction === 'up' ? 'Higher' : direction === 'down' ? 'Lower' : 'Both')
      : (direction === 'up' ? 'Rise' : direction === 'down' ? 'Fall' : 'Both');
  } else if (config.tradeType === 'Touch & No Touch') {
    inferredOption = momentumStrength >= 0.35 ? 'Touch' : 'No Touch';
  } else if (config.tradeType === 'Multipliers' || config.tradeType === 'Turbos') {
    inferredOption = direction === 'up' ? 'Up' : direction === 'down' ? 'Down' : 'Both';
  } else if (config.tradeType === 'Vanillas') {
    inferredOption = direction === 'up' ? 'Call' : direction === 'down' ? 'Put' : 'Both';
  } else if (config.tradeType === 'Accumulators') {
    inferredOption = 'Accumulate';
  } else {
    inferredOption = direction === 'up' ? 'Rise' : direction === 'down' ? 'Fall' : 'Both';
  }
  return { option: inferredOption, direction, score: Math.round(score),
    supportingFamilies: strategies.map(s => s.family),
    evidence: { directionalAgreement, momentumStrength, volatility: regime?.volatility ?? null,
      rangePosition: reversion?.rangePosition ?? null, emaDirection: emaTrend?.direction ?? 'unavailable',
      emaAligned, emaConflict, breakoutDirection: breakout?.direction ?? 'unavailable',
      breakoutAligned, breakoutConflict, pattern: pattern?.pattern ?? 'none',
      patternConfirmed },
    note: 'Relative multi-family setup score; EMA and confirmed structure are supporting evidence, not a calibrated probability.' };
}

export async function evaluateStrategyEnsemble(prices, config = {}) {
  const clean = (prices || []).map(Number).filter(Number.isFinite);
  const min = config.tradeType === 'Digits' ? 200 : 80;
  if (clean.length < min) return {
    ready: false, tradable: false, sampleSize: clean.length, strategies: [],
    candidate: null, reasons: [`Building live sample: ${clean.length}/${min} observations.`],
    conviction: null, decision: 'COLLECTING'
  };
  const jobs = config.tradeType === 'Digits'
    // Price structure is retained as context for digit contracts only. It does
    // not vote on Over/Under, Matches/Differs or Even/Odd outcomes.
    ? [() => digitStrategies(clean, config), () => marketStructureStrategies(clean)]
    : [() => contractSpecificStrategies(clean, config)];
  const strategyGroups = await Promise.all(jobs.map(run => Promise.resolve().then(run)));
  const strategies = strategyGroups.flat();
  const candidate = rankOpportunity(strategies, config);
  const historyConfig = { ...config, option: candidate?.option ?? config.option };
  const historicalPerformance = config.symbol
    ? getContractPerformance(historyConfig)
    : { trades: 0, wins: 0, losses: 0, winRate: null, netProfit: 0, sampleSufficient: false };
  const historicallyWeak = historicalPerformance.trades >= 30 && historicalPerformance.netProfit <= 0;
  // Digit candidates must show a statistically conservative edge over the exact contract baseline.
  // A neutral score or a noisy point estimate is not enough to authorize a candidate.
  const hasDigitStrategies = strategies.some(strategy => strategy.family === 'digit-distribution');
  const digitEvidenceBacked = !hasDigitStrategies || (Number(candidate?.evidence?.sampleSize) >= 200
    && Number(candidate?.evidence?.conservativeEdge) > 0
    && Number(candidate?.evidence?.holdoutSamples) >= 50
    && Number(candidate?.evidence?.holdoutConservativeEdge) > 0);
  const promising = Boolean(candidate && candidate.option !== 'Both' && candidate.score >= 50
    && digitEvidenceBacked && !historicallyWeak);
  return {
    ready: true, tradable: false, sampleSize: clean.length, strategies, historicalPerformance,
    candidate: promising ? candidate : null,
    watchCandidate: candidate, conviction: candidate?.score ?? null,
    decision: historicallyWeak ? 'HISTORICALLY_WEAK' : promising ? 'CANDIDATE' : 'MONITOR',
    reasons: promising
      ? ['A comparatively strong live setup was detected; this score is a ranking aid, not a calibrated win probability.', 'Automated execution remains gated pending independent validation and payout-aware expected value.', historicalPerformance.trades ? `Exact-configuration history: ${historicalPerformance.trades} trades, ${(historicalPerformance.winRate * 100).toFixed(1)}% wins, net ${historicalPerformance.netProfit.toFixed(2)}.` : 'No settled history exists yet for this exact configuration.']
      : [historicallyWeak ? 'Candidate suppressed: this exact configuration has at least 30 settled trades and non-positive cumulative P/L.' : 'No directional setup is currently supported by the live evidence; continue scanning.', historicalPerformance.trades ? `Exact-configuration history: ${historicalPerformance.trades} trades, ${(historicalPerformance.winRate * 100).toFixed(1)}% wins, net ${historicalPerformance.netProfit.toFixed(2)}.` : 'No settled history exists yet for this exact configuration.']
  };
}

/** Fast, synchronous final gate immediately before requesting a proposal/buy. */
export function validateEntryWindow(signal, {
  now = Date.now(), maxSignalAgeMs = 2500, proposalBudgetMs = 1200,
  minimumRemainingMs = 500, contractDurationMs = null, latestTickAt = null
} = {}) {
  const created = Number(signal?.createdAt || signal?.timestamp || 0);
  const age = now - created;
  if (!created || age < 0 || age > maxSignalAgeMs) return { valid: false, reason: 'Signal is stale or has an invalid timestamp.' };
  if (signal?.sourceTickAt !== undefined) {
    const sourceTickAt = Number(signal.sourceTickAt);
    const latest = Number(latestTickAt);
    if (!Number.isFinite(sourceTickAt) || !Number.isFinite(latest) || sourceTickAt !== latest) {
      return { valid: false, reason: 'The market has printed a new tick since this signal; recalculate before entry.' };
    }
  }
  if (signal?.option === 'Both') return { valid: false, reason: 'A specific contract option must be selected before entry.' };
  const expiry = Number(signal?.expiryEpoch);
  if (signal?.timeframeUnit !== 'Ticks' && Number.isFinite(expiry) && expiry > 0) {
    const remaining = expiry * 1000 - now;
    if (remaining < proposalBudgetMs + minimumRemainingMs) return { valid: false, reason: 'Insufficient time remains to obtain a quote and enter safely.' };
  }
  if (contractDurationMs !== null && (!Number.isFinite(contractDurationMs) || contractDurationMs <= 0)) {
    return { valid: false, reason: 'Contract duration is invalid.' };
  }
  return { valid: true, ageMs: age, proposalBudgetMs, contractDurationMs };
}

/** Payout-aware break-even check. Payout must be the net profit per unit stake. */
export function evaluateExpectedValue({ winProbability, netProfitOnWin, lossOnLoss = 1, uncertainty = 0 }) {
  const p = Number(winProbability), win = Number(netProfitOnWin), loss = Number(lossOnLoss);
  if (![p, win, loss].every(Number.isFinite) || p < 0 || p > 1 || win < 0 || loss < 0) {
    return { valid: false, expectedValue: null, breakEvenProbability: null };
  }
  const lowerBound = clamp(p - Math.max(0, Number(uncertainty) || 0), 0, 1);
  const breakEvenProbability = loss / (win + loss || 1);
  const expectedValue = lowerBound * win - (1 - lowerBound) * loss;
  return { valid: true, lowerBound, breakEvenProbability, expectedValue,
    positive: expectedValue > 0 && lowerBound > breakEvenProbability };
}

/**
 * Require the chronological digit holdout's conservative lower bound to clear
 * the actual Deriv quote's break-even rate plus a safety margin.
 */
export function evaluateDigitHoldoutGate(evidence = {}, quote = {}, {
  minimumSamples = 50,
  safetyMargin = 0.02
} = {}) {
  const sampleSize = Number(evidence.holdoutSamples);
  const probabilityLowerBound = Number(evidence.holdoutLowerBound);
  const askPrice = Number(quote.ask_price ?? quote.askPrice);
  const payout = Number(quote.payout);
  if (!Number.isFinite(sampleSize) || sampleSize < minimumSamples) {
    return { allowed: false, reason: `Chronological holdout is incomplete (${Number.isFinite(sampleSize) ? sampleSize : 0}/${minimumSamples}).` };
  }
  if (!Number.isFinite(askPrice) || !Number.isFinite(payout) || askPrice <= 0 || payout <= askPrice) {
    return { allowed: false, reason: 'The live quote has no valid positive net payout.' };
  }
  if (!Number.isFinite(probabilityLowerBound) || probabilityLowerBound < 0 || probabilityLowerBound > 1) {
    return { allowed: false, reason: 'The chronological holdout has no valid conservative probability bound.' };
  }
  const breakEvenProbability = askPrice / payout;
  const requiredProbability = breakEvenProbability + Math.max(0, Number(safetyMargin) || 0);
  const expectedProfitAtLowerBound = probabilityLowerBound * (payout - askPrice)
    - (1 - probabilityLowerBound) * askPrice;
  const allowed = probabilityLowerBound > requiredProbability && expectedProfitAtLowerBound > 0;
  return {
    allowed,
    reason: allowed ? 'Holdout clears quote break-even and safety margin.'
      : 'Chronological holdout does not clear quote break-even plus the safety margin.',
    sampleSize,
    probabilityLowerBound,
    breakEvenProbability,
    requiredProbability,
    expectedProfitAtLowerBound
  };
}
