/**
 * After a loss, block that exact market/contract/direction setup until a
 * materially different setup is selected. A tick-count cooldown alone is not
 * sufficient evidence that the losing opportunity has changed.
 */
const setupKey = signal => [signal?.symbol || signal?.market || '', signal?.tradeType || '', signal?.subTradeType || '', signal?.option || '', signal?.barrier ?? signal?.predictedDigit ?? '', signal?.duration ?? '', signal?.timeframeUnit || ''].join('|');
export function createEntryExecutionGuard() { return { blockedSetup: null }; }
export function recordSettledSetup(guard, signal, liveTickCount, isWin) {
  if (!guard) return;
  const key = setupKey(signal);
  if (isWin) { if (guard.blockedSetup?.key === key) guard.blockedSetup = null; return; }
  guard.blockedSetup = { key, liveTickCount: Number(liveTickCount) || 0 };
}
export function shouldBlockRepeatedSetup(guard, signal) {
  const blocked = guard?.blockedSetup;
  // Do not release the same losing setup merely because three ticks elapsed.
  // A different market, contract, barrier, duration or direction is a new setup.
  return Boolean(blocked && blocked.key === setupKey(signal));
}

/**
 * Select the highest-ranked candidate that is not the exact setup blocked by
 * the last loss. During post-loss validation, also require a newer full
 * research pass and a live tick from that candidate's own market.
 */
export function selectNextEligibleCandidate(candidates, guard, {
  postLossAt = 0,
  researchUpdatedAt = 0,
  lastLiveAtBySymbol = {}
} = {}) {
  if (!Array.isArray(candidates)) return null;
  const hasFreshResearch = !postLossAt || Number(researchUpdatedAt) > Number(postLossAt);
  if (!hasFreshResearch) return null;
  return candidates.find(candidate => {
    if (!candidate) return false;
    const signal = {
      ...(candidate.signal || {}),
      symbol: candidate.signal?.symbol || candidate.symbol || candidate.signal?.market
    };
    if (shouldBlockRepeatedSetup(guard, signal)) return false;
    if (postLossAt && Number(lastLiveAtBySymbol[candidate.symbol || signal.symbol] || 0) <= Number(postLossAt)) return false;
    return true;
  }) || null;
}

/**
 * Select the highest-ranked candidate that is not the exact setup blocked by
 * the last loss. During post-loss validation, also require a newer full
 * research pass and a live tick from that candidate's own market.
 */
export function selectNextEligibleCandidate(candidates, guard, {
  postLossAt = 0,
  researchUpdatedAt = 0,
  lastLiveAtBySymbol = {}
} = {}) {
  if (!Array.isArray(candidates)) return null;
  const hasFreshResearch = !postLossAt || Number(researchUpdatedAt) > Number(postLossAt);
  if (!hasFreshResearch) return null;
  return candidates.find(candidate => {
    if (!candidate) return false;
    const signal = {
      ...(candidate.signal || {}),
      symbol: candidate.signal?.symbol || candidate.symbol || candidate.signal?.market
    };
    if (shouldBlockRepeatedSetup(guard, signal)) return false;
    if (postLossAt && Number(lastLiveAtBySymbol[candidate.symbol || signal.symbol] || 0) <= Number(postLossAt)) return false;
    return true;
  }) || null;
}
