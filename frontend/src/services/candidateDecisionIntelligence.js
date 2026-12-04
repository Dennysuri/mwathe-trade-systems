const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/**
 * Operational Thamira assessment. This is a validation-quality index, never
 * a predicted win probability and never a substitute for broker/account gates.
 */
export function assessCandidateConfidence({ candidate, report, marketProfile } = {}) {
  if (!candidate || !report || !candidate.evidence) return null;
  const edge = Number(candidate.evidence.conservativeEdge);
  const sampleSize = Number(candidate.evidence.sampleSize ?? report.sampleSize ?? 0);
  const stabilityDrift = Math.max(0, Number(candidate.evidence.stabilityDrift) || 0);
  if (!Number.isFinite(edge) || edge <= 0 || !Number.isFinite(sampleSize) || sampleSize < 1) {
    return { qualified: false, confidenceIndex: 0, components: {}, reason: 'Insufficient conservative edge or sample evidence.' };
  }
  const edgeStrength = clamp(edge / 0.15, 0, 1);
  const sampleStrength = clamp(sampleSize / 500, 0, 1);
  const stabilityStrength = 1 - clamp(stabilityDrift * 4, 0, 1);
  const history = report.historicalPerformance || {};
  const historyTrades = Number(history.trades) || 0;
  const historyStrength = historyTrades >= 30
    ? clamp(((Number(history.winRate) || 0) - 0.5) / 0.4, 0, 1)
    : 0.5;
  const freshness = marketProfile?.fresh === false ? 0 : 1;
  const confidence = 100 * (
    edgeStrength * 0.45 + sampleStrength * 0.25 +
    stabilityStrength * 0.20 + historyStrength * 0.10
  ) * freshness;
  return {
    qualified: report.ready === true && report.candidate != null && edge > 0 && sampleSize >= 200 && freshness > 0,
    confidenceIndex: Math.round(confidence),
    components: {
      conservativeEdge: Math.round(edgeStrength * 100),
      evidenceDepth: Math.round(sampleStrength * 100),
      distributionStability: Math.round(stabilityStrength * 100),
      settledHistory: Math.round(historyStrength * 100),
      liveFreshness: Math.round(freshness * 100)
    },
    reason: 'Combined conservative edge, evidence depth, distribution stability and exact-profile history; not a win probability.'
  };
}

/** Validation confidence leads; raw setup score is only a final tie-breaker. */
export function rankValidatedCandidates(candidates = []) {
  return [...candidates].sort((a, b) =>
    (Number(b.thamira?.confidenceIndex) - Number(a.thamira?.confidenceIndex)) ||
    (Number(b.edge) - Number(a.edge)) ||
    (Number(b.score) - Number(a.score))
  );
}
