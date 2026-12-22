/**
 * Adaptive Accumulator planning.
 *
 * Uses recent tick stability and volatility clustering to choose a conservative
 * duration from the app's supported 1–85 tick range. This is a heuristic risk
 * filter, not a calibrated knockout probability. Growth stays at 1% because
 * Deriv documents that lower growth rates provide a wider permitted range.
 */
export function selectAccumulatorPlan(prices, stake = 1) {
  const values = (prices || []).map(Number).filter(Number.isFinite).slice(-120);
  if (values.length < 30) return null;
  const moves = values.slice(1).map((value, index) => Math.abs(value - values[index])).filter(Number.isFinite);
  if (moves.length < 29) return null;
  const sorted = [...moves].sort((a, b) => a - b);
  const percentile = p => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] || 0;
  const median = percentile(0.5);
  const p90 = percentile(0.9);
  const p95 = percentile(0.95);
  const average = moves.reduce((sum, value) => sum + value, 0) / moves.length;
  const burstRatio = median > 0 ? p90 / median : (p90 > 0 ? 99 : 1);
  const volatilityRatio = average > 0 ? p95 / average : 1;
  const recent = moves.slice(-20);
  const recentAverage = recent.reduce((sum, value) => sum + value, 0) / Math.max(1, recent.length);
  const prior = moves.slice(-60, -20);
  const priorAverage = prior.reduce((sum, value) => sum + value, 0) / Math.max(1, prior.length);
  const expandingVolatility = priorAverage > 0 && recentAverage / priorAverage > 1.35;

  let duration;
  if (expandingVolatility || burstRatio >= 4.5 || volatilityRatio >= 3.2) duration = 10;
  else if (burstRatio >= 3.5 || volatilityRatio >= 2.8) duration = 15;
  else if (burstRatio >= 3 || volatilityRatio >= 2.5) duration = 20;
  else if (burstRatio >= 2.5 || volatilityRatio >= 2.2) duration = 30;
  else if (burstRatio >= 2.1 || volatilityRatio >= 1.9) duration = 40;
  else if (burstRatio >= 1.8 || volatilityRatio >= 1.7) duration = 55;
  else if (burstRatio >= 1.5 || volatilityRatio >= 1.5) duration = 70;
  else duration = 85;

  const growthRate = 0.01;
  const numericStake = Number(stake);
  const takeProfit = Number.isFinite(numericStake) && numericStake > 0
    ? Math.max(0.01, Math.round((numericStake * ((1 + growthRate) ** duration - 1)) * 100) / 100)
    : null;
  return {
    duration,
    timeframeUnit: 'Ticks',
    growthRate,
    takeProfit,
    riskMetrics: { burstRatio, volatilityRatio, expandingVolatility, recentAverage, priorAverage },
    selectionReason: expandingVolatility
      ? 'Recent volatility is expanding; using the shortest supported exposure.'
      : 'Duration selected from recent tick volatility and movement-burst behaviour.'
  };
}
