// After a losing settlement, require agreement from distinct markets on the
// same exact contract profile and direction. Agreement only counts when each
// market independently passes its own evidence checks; matching labels alone
// are not evidence. This is not a win-probability estimate.
const profileKey = signal => [
  signal?.tradeType || '',
  signal?.subTradeType || '',
  signal?.option || '',
  signal?.predictedDigit ?? signal?.barrier ?? '',
  signal?.timeframeUnit || '',
  Number(signal?.duration) || ''
].join('|');

function hasQualifiedMarketEvidence(candidate) {
  if (!candidate || candidate.qualified !== true || candidate.postLossEvidence !== true) return false;
  const reportCandidate = candidate.report?.candidate;
  if (!reportCandidate || reportCandidate.option !== (candidate.signal || candidate).option) return false;
  const evidence = reportCandidate.evidence;
  if (!evidence || typeof evidence !== 'object') return false;

  if (reportCandidate.option === 'Over' || reportCandidate.option === 'Under'
      || reportCandidate.option === 'Matches' || reportCandidate.option === 'Differs'
      || reportCandidate.option === 'Even' || reportCandidate.option === 'Odd') {
    const baseline = Number(evidence.baseline);
    const recent = Number(evidence.recentObserved);
    const older = Number(evidence.olderObserved);
    return Number(evidence.sampleSize) >= 100
      && Number(evidence.conservativeEdge) > 0
      && reportCandidate.consistentAcrossWindows === true
      && Number.isFinite(baseline)
      && Number.isFinite(recent) && recent > baseline
      && Number.isFinite(older) && older > baseline;
  }

  // Directional contracts must have a non-neutral directional signal from
  // this market's own evaluation, not merely the same selected option label.
  return Number(evidence.directionalAgreement) > 0.5
    && Number(evidence.momentumStrength) > 0;
}

export function requiredPostLossMarketAgreement(consecutiveLosses = 1) {
  return Math.min(3, Math.max(2, Math.floor(Number(consecutiveLosses) || 1) + 1));
}

export function hasPostLossMarketConsensus(candidate, candidates = [], consecutiveLosses = 1) {
  if (!candidate || !hasQualifiedMarketEvidence(candidate)) return false;
  const signal = candidate.signal || candidate;
  const symbol = candidate.symbol || signal.symbol || signal.market || '';
  const key = profileKey(signal);
  if (!symbol || !key) return false;

  const supportingMarkets = new Set([symbol]);
  for (const peer of candidates) {
    if (!peer || !hasQualifiedMarketEvidence(peer)) continue;
    const peerSignal = peer.signal || peer;
    const peerSymbol = peer.symbol || peerSignal.symbol || peerSignal.market || '';
    if (!peerSymbol || peerSymbol === symbol) continue;
    if (profileKey(peerSignal) === key) supportingMarkets.add(peerSymbol);
  }
  return supportingMarkets.size >= requiredPostLossMarketAgreement(consecutiveLosses);
}
