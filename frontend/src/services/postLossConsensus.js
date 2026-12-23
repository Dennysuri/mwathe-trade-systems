// After a losing settlement, require agreement from distinct markets on the
// same exact contract profile and direction before allowing another recovery
// entry. This is an evidence-confluence gate, not a win-probability estimate.
const profileKey = signal => [
  signal?.tradeType || '',
  signal?.subTradeType || '',
  signal?.option || '',
  signal?.predictedDigit ?? signal?.barrier ?? '',
  signal?.timeframeUnit || '',
  Number(signal?.duration) || ''
].join('|');

export function requiredPostLossMarketAgreement(consecutiveLosses = 1) {
  return Math.min(3, Math.max(2, Math.floor(Number(consecutiveLosses) || 1) + 1));
}

export function hasPostLossMarketConsensus(candidate, candidates = [], consecutiveLosses = 1) {
  if (!candidate) return false;
  const signal = candidate.signal || candidate;
  const symbol = candidate.symbol || signal.symbol || signal.market || '';
  const key = profileKey(signal);
  if (!symbol || !key) return false;
  const supportingMarkets = new Set([symbol]);
  for (const peer of candidates) {
    if (!peer) continue;
    const peerSignal = peer.signal || peer;
    const peerSymbol = peer.symbol || peerSignal.symbol || peerSignal.market || '';
    if (!peerSymbol || peerSymbol === symbol) continue;
    if (profileKey(peerSignal) === key) supportingMarkets.add(peerSymbol);
  }
  return supportingMarkets.size >= requiredPostLossMarketAgreement(consecutiveLosses);
}
