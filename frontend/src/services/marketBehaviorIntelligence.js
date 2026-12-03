const MAX_TICKS = 500;
const MIN_FRESHNESS_MS = 3000;
const MAX_FRESHNESS_MS = 15000;
const marketWindows = new Map();

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const median = values => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const digitOf = (quote, pipSize) => {
  const value = Number(quote);
  if (!Number.isFinite(value)) return null;
  const precision = Number(pipSize);
  const decimals = Number.isInteger(precision) && precision >= 0 && precision <= 10
    ? value.toFixed(precision).split('.')[1] || ''
    : String(quote).split('.')[1] || '';
  const digit = Number(decimals ? decimals.slice(-1) : String(Math.abs(Math.trunc(value))).slice(-1));
  return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : null;
};

function stateFor(symbol) {
  if (!marketWindows.has(symbol)) marketWindows.set(symbol, { prices: [], times: [], pipSize: null });
  return marketWindows.get(symbol);
}

/** Historical prices seed each market independently; they do not fabricate tick timestamps. */
export function seedMarketHistory(symbol, prices, pipSize = null) {
  if (!symbol || !Array.isArray(prices)) return null;
  const state = stateFor(symbol);
  state.prices = prices.map(Number).filter(Number.isFinite).slice(-MAX_TICKS);
  if (pipSize !== null && pipSize !== undefined && Number.isInteger(Number(pipSize))) state.pipSize = Number(pipSize);
  return getMarketBehaviorProfile(symbol);
}

/** Live Deriv ticks update only their own market's rolling profile. */
export function recordMarketTick(symbol, quote, timestamp = Date.now(), pipSize = null) {
  const value = Number(quote), time = Number(timestamp);
  if (!symbol || !Number.isFinite(value) || !Number.isFinite(time)) return null;
  const state = stateFor(symbol);
  state.prices.push(value);
  state.prices = state.prices.slice(-MAX_TICKS);
  state.times.push(time);
  state.times = state.times.slice(-MAX_TICKS);
  if (Number.isInteger(Number(pipSize)) && Number(pipSize) >= 0 && Number(pipSize) <= 10) state.pipSize = Number(pipSize);
  return getMarketBehaviorProfile(symbol, time);
}

export function getMarketBehaviorProfile(symbol, now = Date.now()) {
  const state = marketWindows.get(symbol);
  if (!state) return { symbol, observations: 0, liveTicks: 0, fresh: false, freshnessWindowMs: MIN_FRESHNESS_MS,
    medianTickIntervalMs: null, ticksPerMinute: null, volatility: null, digitDistribution: Array(10).fill(0) };
  const intervals = state.times.slice(1).map((time, index) => time - state.times[index])
    .filter(value => Number.isFinite(value) && value > 0);
  const medianTickIntervalMs = median(intervals);
  const freshnessWindowMs = clamp((medianTickIntervalMs || 750) * 4, MIN_FRESHNESS_MS, MAX_FRESHNESS_MS);
  const lastLiveTickAt = state.times.at(-1) ?? null;
  const tickAgeMs = lastLiveTickAt === null ? null : Math.max(0, now - lastLiveTickAt);
  const digits = state.prices.map(value => digitOf(value, state.pipSize)).filter(value => value !== null);
  const counts = Array(10).fill(0);
  digits.forEach(digit => { counts[digit] += 1; });
  const digitDistribution = counts.map(count => digits.length ? count / digits.length : 0);
  const moves = state.prices.slice(1).map((value, index) => Math.abs(value - state.prices[index]) / Math.max(Math.abs(state.prices[index]), Number.EPSILON));
  const volatility = moves.length ? moves.slice(-100).reduce((sum, value) => sum + value, 0) / Math.min(100, moves.length) : null;
  const fresh = tickAgeMs !== null && tickAgeMs <= freshnessWindowMs;
  return {
    symbol, observations: state.prices.length, liveTicks: state.times.length,
    fresh, tickAgeMs, freshnessWindowMs, medianTickIntervalMs,
    ticksPerMinute: medianTickIntervalMs ? 60000 / medianTickIntervalMs : null,
    volatility, digitDistribution
  };
}

export function isMarketFresh(symbol, now = Date.now()) {
  return getMarketBehaviorProfile(symbol, now).fresh;
}

export function resetMarketBehaviorProfiles() {
  marketWindows.clear();
}
