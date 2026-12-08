/**
 * Over-only purchase gate. A signal must first pass the chronological
 * out-of-sample evidence test, then clear the live quote's break-even rate.
 */
export function evaluateOverExecutionEvidence(features = {}, quote = {}, {
  targetWinRate = 0.90,
  safetyMargin = 0.02,
  minimumEffectiveTrades = 150
} = {}) {
  const ask = Number(quote.ask_price ?? quote.askPrice);
  const payout = Number(quote.payout);
  const breakEvenRate = ask > 0 && payout > ask ? ask / payout : NaN;
  const trades = Number(features.outOfSampleTrades);
  const effectiveTrades = Number(features.outOfSampleEffectiveTrades);
  const winRate = Number(features.outOfSampleWinRate);
  const lowerBound = Number(features.outOfSampleLowerBound);
  const configuredMinimum = Number(features.minimumEffectiveHoldout);
  const requiredSample = Number.isFinite(configuredMinimum)
    ? Math.max(30, configuredMinimum) : minimumEffectiveTrades;

  if (!Number.isFinite(ask) || !Number.isFinite(payout) || ask <= 0 || payout <= ask) {
    return { allowed: false, reason: 'Invalid quote or no positive net payout.' };
  }
  if (!Number.isFinite(trades) || !Number.isFinite(effectiveTrades)
      || effectiveTrades < requiredSample) {
    return { allowed: false, reason: 'Insufficient independent holdout trades.' };
  }
  if (!Number.isFinite(winRate) || winRate < 0.93
      || !Number.isFinite(lowerBound) || lowerBound < targetWinRate) {
    return { allowed: false, reason: 'Holdout evidence does not support the 90% win-rate target.' };
  }
  const requiredLowerBound = Math.max(targetWinRate, breakEvenRate + safetyMargin);
  if (lowerBound <= requiredLowerBound) {
    return {
      allowed: false,
      reason: 'Holdout confidence does not clear quote break-even plus the safety margin.',
      breakEvenRate,
      lowerBound,
      requiredLowerBound
    };
  }
  return { allowed: true, breakEvenRate, lowerBound, requiredLowerBound };
}
