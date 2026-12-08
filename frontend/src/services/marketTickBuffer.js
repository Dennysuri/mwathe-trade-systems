/**
 * Bounded tick buffers for bot research. Historical observations seed the
 * window; live ticks received while history is loading are appended afterward.
 */
export const MARKET_TICK_BUFFER_SIZE = 500;

const finiteValues = values => (Array.isArray(values) ? values : [])
  .filter(value => value !== null && value !== undefined && value !== '')
  .map(Number)
  .filter(Number.isFinite);

export function seedTickBuffer(historicalPrices, pendingLiveTicks = [], maxSize = MARKET_TICK_BUFFER_SIZE) {
  const limit = Math.max(1, Math.floor(Number(maxSize) || MARKET_TICK_BUFFER_SIZE));
  return [...finiteValues(historicalPrices), ...finiteValues(pendingLiveTicks)].slice(-limit);
}

export function appendTickBuffer(buffer, quote, maxSize = MARKET_TICK_BUFFER_SIZE) {
  const value = Number(quote);
  const next = Array.isArray(buffer) ? buffer : [];
  if (!Number.isFinite(value)) return next;

  const limit = Math.max(1, Math.floor(Number(maxSize) || MARKET_TICK_BUFFER_SIZE));
  // Buffers are internal mutable refs, not React state. Append in place and
  // trim in batches so every live tick does not remap/copy up to 5,000 values.
  // The temporary headroom is at most 5% (capped at 256 observations).
  next.push(value);
  const trimChunk = Math.max(1, Math.min(256, Math.floor(limit * 0.05)));
  if (next.length >= limit + trimChunk) next.splice(0, trimChunk);
  return next;
}
