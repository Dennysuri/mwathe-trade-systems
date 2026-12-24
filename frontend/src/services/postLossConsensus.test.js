import test from 'node:test';
import assert from 'node:assert/strict';
import { hasPostLossMarketConsensus, requiredPostLossMarketAgreement } from './postLossConsensus.js';

const digitCandidate = (symbol, overrides = {}) => {
  const signal = { symbol, tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over',
    predictedDigit: 3, timeframeUnit: 'Ticks', duration: 1 };
  const reportCandidate = {
    option: 'Over',
    consistentAcrossWindows: true,
    evidence: {
      sampleSize: 250, conservativeEdge: 0.04, baseline: 0.6,
      recentObserved: 0.68, olderObserved: 0.66,
      ...overrides
    }
  };
  return { symbol, signal, qualified: true, postLossEvidence: true, report: { candidate: reportCandidate } };
};

test('post-loss market agreement rises with the losing streak and caps at three markets', () => {
  assert.equal(requiredPostLossMarketAgreement(1), 2);
  assert.equal(requiredPostLossMarketAgreement(2), 3);
  assert.equal(requiredPostLossMarketAgreement(3), 3);
  assert.equal(requiredPostLossMarketAgreement(0), 2);
});

test('one loss requires two distinct markets with independently qualified digit evidence', () => {
  const first = digitCandidate('1HZ30V');
  assert.equal(hasPostLossMarketConsensus(first, [first], 1), false);
  assert.equal(hasPostLossMarketConsensus(first, [first, digitCandidate('1HZ50V')], 1), true);
});

test('two or more consecutive losses require three distinct evidence-qualified markets', () => {
  const first = digitCandidate('1HZ30V');
  const two = [first, digitCandidate('1HZ50V')];
  const three = [...two, digitCandidate('1HZ90V')];
  assert.equal(hasPostLossMarketConsensus(first, two, 2), false);
  assert.equal(hasPostLossMarketConsensus(first, three, 2), true);
  assert.equal(hasPostLossMarketConsensus(first, three, 4), true);
});

test('matching option labels do not count when a peer lacks its own positive conservative edge', () => {
  const first = digitCandidate('1HZ30V');
  const weakPeer = digitCandidate('1HZ50V', { conservativeEdge: 0 });
  assert.equal(hasPostLossMarketConsensus(first, [first, weakPeer], 1), false);
});

test('post-loss digit evidence must contain both fresh 50-observation windows', () => {
  const first = digitCandidate('1HZ30V', { sampleSize: 99 });
  assert.equal(hasPostLossMarketConsensus(first, [first, digitCandidate('1HZ50V')], 1), false);
});

test('matching option labels do not count when a peer fails recent/older window consistency', () => {
  const first = digitCandidate('1HZ30V');
  const driftingPeer = digitCandidate('1HZ50V', { olderObserved: 0.58 });
  assert.equal(hasPostLossMarketConsensus(first, [first, driftingPeer], 1), false);
});

test('pre-loss research evidence cannot authorize a post-loss entry', () => {
  const first = digitCandidate('1HZ30V');
  first.postLossEvidence = false;
  assert.equal(hasPostLossMarketConsensus(first, [first, digitCandidate('1HZ50V')], 1), false);
});

test('matching option labels do not count without a complete independent research candidate', () => {
  const first = digitCandidate('1HZ30V');
  const labelOnlyPeer = {
    symbol: '1HZ50V',
    signal: { ...first.signal, symbol: '1HZ50V' },
    qualified: true
  };
  assert.equal(hasPostLossMarketConsensus(first, [first, labelOnlyPeer], 1), false);
});

test('different directions, barriers, durations, or contract types do not count as agreement', () => {
  const first = digitCandidate('1HZ30V');
  const under = digitCandidate('1HZ50V');
  under.signal.option = 'Under';
  under.report.candidate.option = 'Under';
  const differentBarrier = digitCandidate('1HZ90V');
  differentBarrier.signal.predictedDigit = 4;
  assert.equal(hasPostLossMarketConsensus(first, [first, under, differentBarrier], 1), false);
});

test('an unqualified candidate cannot authorize post-loss entry', () => {
  const first = digitCandidate('1HZ30V');
  first.qualified = false;
  assert.equal(hasPostLossMarketConsensus(first, [first, digitCandidate('1HZ50V')], 1), false);
});
