/**
 * AutoD uses a one-tick prediction/expiry horizon wherever the Deriv contract
 * family supports tick-duration contracts. Broker-native exceptions remain:
 * Multipliers have no expiry duration, Accumulators require at least 10 ticks,
 * and Vanillas use an absolute expiry timestamp rather than tick duration.
 */
export function resolveAutoContractTiming({ tradeType, subTradeType } = {}) {
  if (tradeType === 'Multipliers') {
    return { timeframeMode: 'Auto', timeframeUnit: 'Auto', duration: null, expiryEpoch: null };
  }
  if (tradeType === 'Vanillas') {
    // Vanilla proposals require date_expiry; their contract specification does
    // not expose a one-tick duration. Keep the shortest existing native expiry.
    return { timeframeMode: 'Auto', timeframeUnit: 'Minutes', duration: 1,
      expiryEpoch: Math.floor(Date.now() / 1000) + 60 };
  }
  if (tradeType === 'Touch & No Touch' || (tradeType === 'Ups & Downs' && subTradeType === 'Higher/Lower') || tradeType === 'Turbos') {
    return { timeframeMode: 'Auto', timeframeUnit: 'Ticks', duration: 5, expiryEpoch: null };
  }
  if (tradeType === 'Accumulators') {
    // Deriv accumulator contracts have a 10-tick minimum in this app's contract rules.
    return { timeframeMode: 'Auto', timeframeUnit: 'Ticks', duration: 10, expiryEpoch: null };
  }
  return { timeframeMode: 'Auto', timeframeUnit: 'Ticks', duration: 1, expiryEpoch: null };
}
