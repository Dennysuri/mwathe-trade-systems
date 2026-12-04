const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const wilsonLower = (wins, total, z = 1.96) => {
  if (!total) return 0;
  const p = wins / total, z2 = z * z, denominator = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p) / total) + z2 / (4 * total * total));
  return clamp((center - spread) / denominator, 0, 1);
};

const lastDigit = (quote, pipSize) => {
  const value = Number(quote);
  if (!Number.isFinite(value)) return null;
  const precision = Number(pipSize);
  const formatted = Number.isInteger(precision) && precision >= 0 && precision <= 10
    ? value.toFixed(precision) : String(quote);
  const decimals = formatted.includes('.') ? formatted.split('.').at(-1) : '';
  const digit = Number((decimals || formatted).slice(-1));
  return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : null;
};

const isWinningDigit = (digit, signal) => {
  const target = Number(signal?.predictedDigit);
  if (signal?.subTradeType === 'Over/Under') {
    return signal.option === 'Over' ? digit > target : signal.option === 'Under' ? digit < target : false;
  }
  if (signal?.subTradeType === 'Matches/Differs') {
    return signal.option === 'Matches' ? digit === target : signal.option === 'Differs' ? digit !== target : false;
  }
  if (signal?.subTradeType === 'Even/Odd') {
    return signal.option === 'Even' ? digit % 2 === 0 : signal.option === 'Odd' ? digit % 2 === 1 : false;
  }
  return false;
};

function temporalEvidence(ticks, signal, baseline, pipSize) {
  const digits = (ticks || []).map(value => lastDigit(value, pipSize)).filter(Number.isInteger);
  if (!digits.length || !Number.isFinite(baseline)) {
    return { horizons: [], horizonAgreement: 0, holdoutEdge: null, holdoutLowerEdge: null,
      blockAgreement: 0, lagOneCorrelation: 0, effectiveSampleSize: digits.length };
  }
  const wins = digits.map(digit => isWinningDigit(digit, signal) ? 1 : 0);
  const horizons = [100, 200, 500].filter(size => wins.length >= size).map(size => {
    const window = wins.slice(-size);
    const count = window.reduce((sum, value) => sum + value, 0);
    const observed = count / window.length;
    return { observations: size, observed, edge: observed - baseline,
      conservativeEdge: wilsonLower(count, size) - baseline };
  });
  const positiveHorizons = horizons.filter(row => row.edge > 0).length;
  const horizonAgreement = horizons.length ? positiveHorizons / horizons.length : 0;
  const holdoutSize = Math.min(wins.length, Math.max(40, Math.floor(wins.length * 0.25)));
  const holdout = wins.slice(-holdoutSize);
  const holdoutWins = holdout.reduce((sum, value) => sum + value, 0);
  const holdoutObserved = holdout.length ? holdoutWins / holdout.length : null;
  const holdoutEdge = holdoutObserved === null ? null : holdoutObserved - baseline;
  const holdoutLowerEdge = holdout.length ? wilsonLower(holdoutWins, holdout.length) - baseline : null;
  const blockSize = Math.floor(wins.length / 4);
  const blocks = blockSize >= 30
    ? Array.from({ length: 4 }, (_, index) => wins.slice(index * blockSize, (index + 1) * blockSize))
    : [];
  const blockAgreement = blocks.length
    ? blocks.filter(block => block.reduce((sum, value) => sum + value, 0) / block.length > baseline).length / blocks.length
    : 0;
  const mean = wins.reduce((sum, value) => sum + value, 0) / wins.length;
  const variance = wins.reduce((sum, value) => sum + (value - mean) ** 2, 0) / wins.length;
  let lagOneCorrelation = 0;
  if (variance > 0 && wins.length > 2) {
    let covariance = 0;
    for (let index = 0; index < wins.length - 1; index++) {
      covariance += (wins[index] - mean) * (wins[index + 1] - mean);
    }
    lagOneCorrelation = clamp((covariance / (wins.length - 1)) / variance, -1, 1);
  }
  // Positive serial dependence reduces the amount of independent evidence.
  const effectiveSampleSize = Math.max(1, Math.min(wins.length,
    Math.round(wins.length / (1 + 2 * Math.max(0, lagOneCorrelation)))));
  return { horizons, horizonAgreement, holdoutEdge, holdoutLowerEdge, blockAgreement,
    lagOneCorrelation, effectiveSampleSize };
}

/**
 * Thamira is an evidence-quality assessment, not consciousness or a win probability.
 * It combines conservative edge, exact-contract difficulty, multi-horizon agreement,
 * an out-of-sample holdout, dependence-adjusted sample depth, market regime and
 * exact-profile settled history. Broker quotes and account risk remain separate gates.
 */
export function assessCandidateConfidence({ candidate, report, marketProfile, signal, ticks, pipSize } = {}) {
  if (!candidate || !report || !candidate.evidence) return null;
  const edge = Number(candidate.evidence.conservativeEdge);
  const sampleSize = Number(candidate.evidence.sampleSize ?? report.sampleSize ?? 0);
  const stabilityDrift = Math.max(0, Number(candidate.evidence.stabilityDrift) || 0);
  const baseline = Number(candidate.evidence.baseline);
  if (!Number.isFinite(edge) || edge <= 0 || !Number.isFinite(sampleSize) || sampleSize < 1) {
    return { qualified: false, confidenceIndex: 0, components: {}, reason: 'Insufficient conservative edge or sample evidence.' };
  }
  if (marketProfile?.fresh === false) {
    return { qualified: false, confidenceIndex: 0, components: { liveFreshness: 0 },
      reason: 'Stale market data cannot contribute validation confidence.' };
  }
  const difficulty = Number.isFinite(baseline) ? clamp(1 - baseline, 0, 1) : 0.5;
  // More difficult contracts need a larger conservative edge; setup score never substitutes for it.
  const requiredEdge = 0.01 + difficulty * 0.025;
  const temporal = temporalEvidence(ticks, signal, baseline, pipSize);
  const edgeStrength = clamp(edge / requiredEdge, 0, 1);
  const requiredSamples = 200 + difficulty * 100;
  const sampleStrength = clamp(temporal.effectiveSampleSize / requiredSamples, 0, 1);
  const stabilityStrength = 1 - clamp(stabilityDrift * 4, 0, 1);
  const horizonStrength = temporal.horizons.length ? temporal.horizonAgreement : 0;
  const holdoutStrength = temporal.holdoutEdge === null ? 0
    : clamp((temporal.holdoutEdge + 0.05) / 0.10, 0, 1);
  const blockStrength = temporal.blockAgreement;
  const serialStrength = 1 - clamp(Math.max(0, temporal.lagOneCorrelation) * 2, 0, 1);
  const history = report.historicalPerformance || {};
  const historyTrades = Number(history.trades) || 0;
  const historyWinRate = Number(history.winRate);
  const historyStrength = historyTrades >= 30
    ? clamp(((Number.isFinite(historyWinRate) ? historyWinRate : 0) - 0.5) / 0.4, 0, 1)
    : 0.5;
  const freshness = marketProfile?.fresh === false ? 0 : 1;
  const cadenceKnown = Number.isFinite(Number(marketProfile?.medianTickIntervalMs))
    && Number(marketProfile.medianTickIntervalMs) > 0;
  const marketRegimeStrength = clamp(Number(marketProfile?.marketRegimeScore ?? 0.5), 0, 1);
  const cadenceStrength = clamp(Number(marketProfile?.cadenceStability ?? 0.5), 0, 1);
  const confidence = 100 * (
    edgeStrength * 0.23 + sampleStrength * 0.13 +
    stabilityStrength * 0.12 + horizonStrength * 0.13 +
    holdoutStrength * 0.10 + blockStrength * 0.05 +
    serialStrength * 0.05 + historyStrength * 0.05 +
    freshness * 0.04 + marketRegimeStrength * 0.10
  );
  const qualified = report.ready === true && report.candidate != null
    && edge >= requiredEdge && sampleSize >= 200
    && temporal.horizons.length >= 2 && temporal.horizonAgreement >= 0.66
    && (temporal.holdoutEdge === null || temporal.holdoutEdge >= -0.02)
    && freshness > 0;
  return {
    qualified,
    confidenceIndex: Math.round(confidence),
    components: {
      conservativeEdge: Math.round(edgeStrength * 100),
      effectiveEvidenceDepth: Math.round(sampleStrength * 100),
      distributionStability: Math.round(stabilityStrength * 100),
      multiHorizonAgreement: Math.round(horizonStrength * 100),
      holdoutValidation: Math.round(holdoutStrength * 100),
      temporalBlockConsistency: Math.round(blockStrength * 100),
      serialIndependence: Math.round(serialStrength * 100),
      settledHistory: Math.round(historyStrength * 100),
      liveFreshness: Math.round(freshness * 100),
      marketRegimeStability: Math.round(marketRegimeStrength * 100),
      cadenceStability: Math.round(cadenceStrength * 100),
      marketTickIntervalMs: cadenceKnown ? Number(marketProfile.medianTickIntervalMs) : null,
      marketTicksPerMinute: Number.isFinite(Number(marketProfile?.ticksPerMinute)) ? Number(marketProfile.ticksPerMinute) : null,
      marketVolatility: Number.isFinite(Number(marketProfile?.volatility)) ? Number(marketProfile.volatility) : null,
      recentVolatility: Number.isFinite(Number(marketProfile?.recentVolatility)) ? Number(marketProfile.recentVolatility) : null,
      volatilityRegimeRatio: Number.isFinite(Number(marketProfile?.volatilityRatio)) ? Number(marketProfile.volatilityRatio) : null
    },
    evidence: { requiredEdge, difficulty, effectiveSampleSize: temporal.effectiveSampleSize,
      horizonAgreement: temporal.horizonAgreement, holdoutEdge: temporal.holdoutEdge,
      holdoutLowerEdge: temporal.holdoutLowerEdge, blockAgreement: temporal.blockAgreement,
      lagOneCorrelation: temporal.lagOneCorrelation, horizons: temporal.horizons },
    reason: 'Evidence index combines contract-adjusted edge, multi-horizon consistency, holdout validation, temporal dependence, market behaviour and settled history; not a win probability.'
  };
}

/** Validation confidence leads; raw setup score is only a final tie-breaker. */
export function rankValidatedCandidates(candidates = []) {
  return [...candidates].sort((a, b) =>
    (Number(b.thamira?.confidenceIndex) - Number(a.thamira?.confidenceIndex)) ||
    (Number(b.edge) - Number(a.edge)) ||
    (Number(b.score) - Number(a.score))
  );
}
