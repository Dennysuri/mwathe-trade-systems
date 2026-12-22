import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStrategyProfiles,
  getStrategyUniverseDefinitions,
  rankLiveStrategyUniverse,
  findSelectedStrategyOpportunity
} from '../src/services/strategyUniverse.js';

test('strategy universe covers all supported families and a duration ladder', () => {
  const profiles = buildStrategyProfiles({ tradeType: 'Digits', subTradeType: 'Even/Odd', option: 'Even', duration: 4, timeframeUnit: 'Ticks', predictedDigit: 6 });
  assert.ok(profiles.length > 80);
  const selected = profiles.find(item => item.profileId === 'Digits|Even/Odd|Ticks|4');
  assert.equal(selected.option, 'Even');
  assert.equal(selected.duration, 4);
  assert.equal(selected.timeframeUnit, 'Ticks');
  assert.ok(profiles.some(item => item.profileId === 'Vanillas|Call/Put|Minutes|1'));
  assert.equal(getStrategyUniverseDefinitions().length, 86);
});

test('strategy universe ranks market and subtype candidates together while preserving research-only status', async () => {
  const prices = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 4) * 0.03 + i * 0.0008);
  const ranked = await rankLiveStrategyUniverse([
    { symbol: 'R_50', name: 'Volatility 50', prices, liveTicks: 3, lastLiveAt: 9950 }
  ], { tradeType: 'Ups & Downs', subTradeType: 'Rise/Fall', option: 'Both', duration: 2, timeframeUnit: 'Ticks' }, { now: 10000 });
  assert.ok(ranked.every(item => item.signal.researchOnly === true));
  assert.ok(ranked.every(item => item.report.tradable === false));
  assert.ok(ranked.every(item => item.profile?.tradeType && item.profile?.subTradeType !== undefined));
  assert.deepEqual(ranked.map(item => item.score), [...ranked.map(item => item.score)].sort((a, b) => b - a));
  const selected = findSelectedStrategyOpportunity(ranked, { tradeType: 'Ups & Downs', subTradeType: 'Rise/Fall' });
  if (selected) assert.ok(selected.profile.profileId.startsWith('Ups & Downs|Rise/Fall|'));
});

test('selected strategy lookup never substitutes a different subtype', () => {
  const rows = [{ profile: { tradeType: 'Digits', subTradeType: 'Over/Under' } }];
  assert.equal(findSelectedStrategyOpportunity(rows, { tradeType: 'Digits', subTradeType: 'Even/Odd' }), null);
});

test('AUTO timeframe does not append a synthetic fixed-duration profile', () => {
  const profiles = buildStrategyProfiles({ tradeType: 'Ups & Downs', subTradeType: 'Higher/Lower', option: 'Higher', duration: 1, timeframeUnit: 'Auto' });
  assert.ok(!profiles.some(item => item.tradeType === 'Ups & Downs' && item.timeframeUnit === 'Auto'));
  assert.ok(profiles.some(item => item.timeframeUnit === 'Ticks' && item.duration >= 5 && item.duration <= 10));
  assert.ok(profiles.some(item => item.timeframeUnit === 'Seconds' && item.duration >= 15 && item.duration <= 59));
  assert.ok(profiles.some(item => item.timeframeUnit === 'Minutes' && item.duration >= 1 && item.duration <= 59));
  assert.ok(profiles.some(item => item.timeframeUnit === 'Hours' && item.duration >= 1 && item.duration <= 23));
});

test('Accumulator duration is adaptive and never taken from the hidden timeframe setting', async () => {
  const { selectAccumulatorPlan } = await import('../src/services/accumulatorIntelligence.js');
  const steady = Array.from({ length: 120 }, (_, i) => 100 + i * 0.01);
  const steadyPlan = selectAccumulatorPlan(steady, 1);
  assert.equal(steadyPlan.duration, 85);
  assert.equal(steadyPlan.timeframeUnit, 'Ticks');
  assert.equal(steadyPlan.growthRate, 0.01);

  const expanding = [100];
  for (let i = 1; i < 100; i++) expanding.push(expanding.at(-1) + 0.01);
  for (let i = 0; i < 20; i++) expanding.push(expanding.at(-1) + 0.1);
  const expandingPlan = selectAccumulatorPlan(expanding, 1);
  assert.equal(expandingPlan.duration, 10);
  assert.ok(expandingPlan.duration < steadyPlan.duration);
  assert.equal(selectAccumulatorPlan([100, 101, 102], 1), null);
});
