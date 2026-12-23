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
export function candidateExecutionKey(candidate) {
  const signal = candidate?.signal || candidate || {};
  return [
    candidate?.symbol || signal.symbol || signal.market || '',
    signal.tradeType || candidate.tradeType || '',
    signal.subTradeType || candidate.subTradeType || '',
    signal.option || candidate.option || '',
    signal.barrier ?? signal.predictedDigit ?? candidate.barrier ?? candidate.predictedDigit ?? '',
    signal.duration ?? candidate.duration ?? '',
    signal.timeframeUnit || candidate.timeframeUnit || ''
  ].join('|');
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
  lastLiveAtBySymbol = {},
  liveTickCountBySymbol = {},
  postLossTickCountsBySymbol = {},
  minimumPostLossTicks = 2,
  excludedCandidateKeys = new Set()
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
    if (excludedCandidateKeys?.has(candidateExecutionKey(candidate))) return false;
    const symbol = candidate.symbol || signal.symbol;
    if (postLossAt && Number(lastLiveAtBySymbol[symbol] || 0) <= Number(postLossAt)) return false;
    if (postLossAt) {
      const ticksSinceLoss = Number(liveTickCountBySymbol[symbol] || 0)
        - Number(postLossTickCountsBySymbol[symbol] || 0);
      if (ticksSinceLoss < Math.max(1, Number(minimumPostLossTicks) || 2)) return false;
      if (Number(signal.createdAt || 0) <= Number(postLossAt)) return false;
    }
    return true;
  }) || null;
}
