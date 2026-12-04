import { rankLiveMarketOpportunities } from './liveOpportunityEngine.js';

// Search a duration ladder rather than one arbitrary default per strategy.
// These are discovery profiles; Deriv's contracts_for/proposal response remains
// authoritative for whether a particular market actually supports the contract.
const STRATEGY_DEFINITIONS = [
  ...['Over/Under', 'Matches/Differs', 'Even/Odd'].flatMap(subTradeType =>
    Array.from({ length: 10 }, (_, i) => ({
      tradeType: 'Digits', subTradeType, timeframeUnit: 'Ticks', duration: i + 1
    }))),
  ...['Rise/Fall', 'Higher/Lower'].flatMap(subTradeType => [
    ...(subTradeType === 'Rise/Fall' ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [5, 6, 7, 8, 9, 10]).map(duration => ({ tradeType: 'Ups & Downs', subTradeType, timeframeUnit: 'Ticks', duration })),
    ...[15, 30, 45, 59].map(duration => ({ tradeType: 'Ups & Downs', subTradeType, timeframeUnit: 'Seconds', duration })),
    ...[1, 5, 15, 30, 45, 59].map(duration => ({ tradeType: 'Ups & Downs', subTradeType, timeframeUnit: 'Minutes', duration })),
    ...[1, 6, 12, 18, 23].map(duration => ({ tradeType: 'Ups & Downs', subTradeType, timeframeUnit: 'Hours', duration }))
  ]),
  ...[5, 6, 7, 8, 9, 10].map(duration => ({
    tradeType: 'Touch & No Touch', subTradeType: 'Touch/No Touch', timeframeUnit: 'Ticks', duration
  })),
  ...[2, 5, 10, 15, 30, 45, 59].map(duration => ({
    tradeType: 'Touch & No Touch', subTradeType: 'Touch/No Touch', timeframeUnit: 'Minutes', duration
  })),
  { tradeType: 'Multipliers', subTradeType: 'Multipliers', timeframeUnit: 'Auto', duration: 1 },
  ...[1, 5, 10, 25, 50, 85].map(duration => ({
    tradeType: 'Accumulators', subTradeType: '', timeframeUnit: 'Ticks', duration
  })),
  ...Array.from({ length: 59 }, (_, index) => index + 1).map(duration => ({
    tradeType: 'Vanillas', subTradeType: 'Call/Put', timeframeUnit: 'Minutes', duration
  })),
  ...Array.from({ length: 23 }, (_, index) => index + 1).map(duration => ({
    tradeType: 'Vanillas', subTradeType: 'Call/Put', timeframeUnit: 'Hours', duration
  })),
  ...[5, 6, 7, 8, 9, 10].map(duration => ({
    tradeType: 'Turbos', subTradeType: 'Turbos', timeframeUnit: 'Ticks', duration
  })),
  ...[15, 30, 45, 59].map(duration => ({ tradeType: 'Turbos', subTradeType: 'Turbos', timeframeUnit: 'Seconds', duration })),
  ...[1, 5, 15, 30, 45, 59].map(duration => ({ tradeType: 'Turbos', subTradeType: 'Turbos', timeframeUnit: 'Minutes', duration })),
  ...[1, 6, 12, 18, 23].map(duration => ({ tradeType: 'Turbos', subTradeType: 'Turbos', timeframeUnit: 'Hours', duration }))
];

export function buildStrategyProfiles(selectedConfig = {}) {
  const profiles = STRATEGY_DEFINITIONS.filter(definition => {
    const selected = definition.tradeType === selectedConfig.tradeType
      && definition.subTradeType === (selectedConfig.subTradeType || '');
    if (!selected || selectedConfig.timeframeUnit === 'Auto' || !selectedConfig.timeframeUnit) return true;
    if (definition.timeframeUnit !== selectedConfig.timeframeUnit) return false;
    const min = Number(selectedConfig.durationMin ?? selectedConfig.duration ?? 1);
    const max = Number(selectedConfig.durationMax ?? selectedConfig.duration ?? min);
    return definition.duration >= Math.min(min, max) && definition.duration <= Math.max(min, max);
  }).map(definition => {
    const selected = definition.tradeType === selectedConfig.tradeType
      && definition.subTradeType === (selectedConfig.subTradeType || '');
    return {
      ...definition,
      duration: definition.duration,
      option: selected && selectedConfig.option && selectedConfig.option !== 'Both'
        ? selectedConfig.option : 'Both',
      predictedDigit: Number.isInteger(Number(selectedConfig.predictedDigit))
        ? Number(selectedConfig.predictedDigit) : 5,
      barrier: selected ? selectedConfig.barrier : undefined,
      multiplier: selectedConfig.multiplier,
      growthRate: selectedConfig.growthRate,
      takeProfit: selectedConfig.takeProfit,
      contractStopLoss: selectedConfig.contractStopLoss,
      profileId: [definition.tradeType, definition.subTradeType || 'default',
        definition.timeframeUnit, definition.duration].join('|')
    };
  });
  // Include a user-selected duration even when it is outside the discovery ladder.
  if (selectedConfig.tradeType && selectedConfig.timeframeUnit && selectedConfig.timeframeUnit !== 'Auto'
      && Number.isFinite(Number(selectedConfig.duration)) && Number(selectedConfig.duration) > 0
      && !profiles.some(p => p.tradeType === selectedConfig.tradeType
        && p.subTradeType === (selectedConfig.subTradeType || '')
        && p.timeframeUnit === selectedConfig.timeframeUnit
        && p.duration === Number(selectedConfig.duration))) {
    profiles.push({
      ...selectedConfig,
      profileId: [selectedConfig.tradeType, selectedConfig.subTradeType || 'default',
        selectedConfig.timeframeUnit, Number(selectedConfig.duration)].join('|')
    });
  }
  return profiles;
}

/**
 * Research every configured strategy/duration profile against every fresh market.
 * A watch candidate is retained even below the old display threshold so Thamira
 * can compare the full opportunity field. Ranking is not trade authorization.
 */
export async function rankLiveStrategyUniverse(markets, selectedConfig = {}, options = {}) {
  const profiles = buildStrategyProfiles(selectedConfig);
  const cycleStartedAt = Date.now();
  const diagnostics = new Map((markets || []).map(m => [m.symbol, {
    symbol: m.symbol, marketName: m.name || m.symbol, status: 'WAITING_FOR_EVALUATION',
    liveTicks: Number(m.liveTicks || 0), liveBufferSize: (m.livePrices || []).length, analysisBufferSize: (m.prices || m.livePrices || []).length,
    lastLiveAt: Number(m.lastLiveAt || 0), profileEvaluations: 0, candidateCount: 0,
    evaluationStartedAt: 0, evaluationCompletedAt: 0, score: null
  }]));
  const groups = await Promise.all(profiles.map(async profile => {
    const ranked = await rankLiveMarketOpportunities(markets, profile, {
      ...options,
      onMarketEvaluation: result => {
        const row = diagnostics.get(result.symbol);
        if (!row) return;
        row.profileEvaluations += 1;
        row.status = result.status;
        row.evaluationStartedAt = row.evaluationStartedAt
          ? Math.min(row.evaluationStartedAt, result.evaluationStartedAt) : result.evaluationStartedAt;
        row.evaluationCompletedAt = Math.max(row.evaluationCompletedAt, result.evaluationCompletedAt);
        if (result.status === 'QUALIFIED_CANDIDATE' || result.status === 'WATCH_CANDIDATE') row.candidateCount += 1;
        if (Number.isFinite(result.score)) row.score = Math.max(row.score ?? -Infinity, result.score);
        row.liveTicks = result.liveTicks; row.liveBufferSize = result.liveBufferSize; row.analysisBufferSize = result.analysisBufferSize ?? row.analysisBufferSize;
        row.lastLiveAt = result.lastLiveAt;
      }
    });
    return ranked.map(item => ({
      ...item,
      profile: {
        profileId: profile.profileId,
        tradeType: profile.tradeType,
        subTradeType: profile.subTradeType,
        timeframeUnit: profile.timeframeUnit,
        duration: profile.duration
      }
    }));
  }));
  const ranked = groups.flat().sort((a, b) =>
    (b.report?.candidate?.score ?? b.score) - (a.report?.candidate?.score ?? a.score));
  const cycleCompletedAt = Date.now();
  const marketLeaders = new Map();
  ranked.forEach(item => {
    const previous = marketLeaders.get(item.symbol);
    if (!previous || item.score > previous.score) {
      marketLeaders.set(item.symbol, { score: item.score, marketName: item.marketName });
    }
  });
  const marketOrder = [...marketLeaders.entries()].sort((a, b) => b[1].score - a[1].score);
  const marketRanks = new Map(marketOrder.map(([symbol], index) => [symbol, index + 1]));
  const rows = [...diagnostics.values()].map(row => {
    const evaluatedAllProfiles = row.profileEvaluations === profiles.length;
    const feedFresh = Boolean(row.lastLiveAt) && cycleCompletedAt - row.lastLiveAt >= 0
      && cycleCompletedAt - row.lastLiveAt <= (options.maxAgeMs ?? 5000);
    // Profile-level sample sufficiency is checked by evaluateStrategyEnsemble
    // against the preloaded + live analysis buffer (200 for Digits, 80 otherwise).
    // This diagnostic is about having a fresh live feed, not accumulating 200 ticks.
    const hasRequiredSamples = row.analysisBufferSize >= 200 && row.liveTicks >= 1;
    return {
      ...row, profileCount: profiles.length, evaluatedAllProfiles, feedFresh, hasRequiredSamples,
      rank: marketRanks.get(row.symbol) ?? null,
      analysisComplete: evaluatedAllProfiles && feedFresh && hasRequiredSamples,
      cycleStartedAt, cycleCompletedAt, cycleDurationMs: cycleCompletedAt - cycleStartedAt
    };
  });
  options.onMarketDiagnostics?.(rows);
  options.onResearchCycle?.({
    cycleStartedAt, cycleCompletedAt, cycleDurationMs: cycleCompletedAt - cycleStartedAt,
    expectedMarkets: (markets || []).length,
    analysedMarkets: rows.filter(row => row.analysisComplete).length,
    profileCount: profiles.length,
    parallelMarketCount: (markets || []).length,
    totalMarketProfileEvaluations: rows.reduce((sum, row) => sum + row.profileEvaluations, 0),
    rankingCount: ranked.length,
    best: ranked[0] ? { symbol: ranked[0].symbol, marketName: ranked[0].marketName, score: ranked[0].score } : null
  });
  return ranked;
}

export function findSelectedStrategyOpportunity(ranked, selectedConfig = {}) {
  return (ranked || []).find(item =>
    item.profile?.tradeType === selectedConfig.tradeType
    && item.profile?.subTradeType === (selectedConfig.subTradeType || '')
  ) || null;
}

export function getStrategyUniverseDefinitions() {
  return STRATEGY_DEFINITIONS.map(item => ({ ...item }));
}
