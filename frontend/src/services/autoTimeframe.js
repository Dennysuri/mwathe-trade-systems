const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const meanAbsMove = values => {
  const moves = (values || []).slice(1).map((value, index) => Math.abs(Number(value) - Number(values[index]))).filter(Number.isFinite);
  return moves.length ? moves.reduce((sum, value) => sum + value, 0) / moves.length : 0;
};

const pickRange = (min, max, ratio) => {
  const normalized = clamp((Number(ratio) - 0.7) / 1.8, 0, 1);
  return clamp(Math.round(min + normalized * (max - min)), min, max);
};

/**
 * Resolve an internal contract duration from the live volatility regime.
 * AUTO is the only user-facing timeframe mode; the returned unit/duration are
 * execution details selected by the bot for contracts that require an expiry.
 */
export function resolveAutoContractTiming({ tradeType, subTradeType, prices = [] } = {}) {
  if (tradeType === 'Multipliers') return { timeframeMode: 'Auto', timeframeUnit: 'Auto', duration: null, expiryEpoch: null };

  const values = (prices || []).map(Number).filter(Number.isFinite).slice(-120);
  const recent = values.slice(-20);
  const baseline = values.slice(-100, -20);
  const recentVolatility = meanAbsMove(recent);
  const baselineVolatility = meanAbsMove(baseline);
  const ratio = baselineVolatility > 0 ? recentVolatility / baselineVolatility : (recentVolatility > 0 ? 1 : 0.5);

  let timeframeUnit = 'Ticks';
  let min = 1;
  let max = 10;

  if (tradeType === 'Digits') {
    timeframeUnit = 'Ticks'; min = 1; max = 10;
  } else if (tradeType === 'Accumulators') {
    timeframeUnit = 'Ticks'; min = 10; max = 85;
  } else if (tradeType === 'Vanillas') {
    if (ratio >= 1.2) { timeframeUnit = 'Minutes'; min = 1; max = 59; }
    else if (ratio >= 0.8) { timeframeUnit = 'Hours'; min = 1; max = 23; }
    else { timeframeUnit = 'Days'; min = 1; max = 30; }
  } else if (tradeType === 'Ups & Downs') {
    if (ratio >= 1.5) { timeframeUnit = 'Ticks'; min = 5; max = 10; }
    else if (ratio >= 1.1) { timeframeUnit = 'Seconds'; min = 15; max = 59; }
    else if (ratio >= 0.7) { timeframeUnit = 'Minutes'; min = 1; max = 59; }
    else { timeframeUnit = 'Hours'; min = 1; max = 23; }
  } else if (tradeType === 'Touch & No Touch') {
    if (ratio >= 1.0) { timeframeUnit = 'Ticks'; min = 1; max = 10; }
    else { timeframeUnit = 'Minutes'; min = 1; max = 59; }
  } else if (tradeType === 'Turbos') {
    if (ratio >= 1.0) { timeframeUnit = 'Ticks'; min = 1; max = 10; }
    else { timeframeUnit = 'Minutes'; min = 1; max = 59; }
  }

  const duration = pickRange(min, max, ratio);
  const unitSeconds = { Ticks: 1, Seconds: 1, Minutes: 60, Hours: 3600, Days: 86400 }[timeframeUnit] || 1;
  return {
    timeframeMode: 'Auto',
    timeframeUnit,
    duration,
    expiryEpoch: Math.floor(Date.now() / 1000) + Math.max(1, duration * unitSeconds),
    volatilityRatio: Number(ratio.toFixed(3))
  };
}
