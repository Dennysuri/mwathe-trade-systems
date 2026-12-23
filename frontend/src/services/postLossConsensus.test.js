import test from 'node:test';
import assert from 'node:assert/strict';
import { hasPostLossMarketConsensus, requiredPostLossMarketAgreement } from './postLossConsensus.js';

const candidate = (symbol, option = 'Over') => ({
  symbol,
  signal: { symbol, tradeType: 'Digits', subTradeType: 'Over/Under', option,
    predictedDigit: 3, timeframeUnit: 'Ticks', duration: 1 }
});

test('post-loss market agreement rises with the losing streak and caps at three markets', () => {
  assert.equal(requiredPostLossMarketAgreement(1), 2);
  assert.equal(requiredPostLossMarketAgreement(2), 3);
  assert.equal(requiredPostLossMarketAgreement(3), 3);
  assert.equal(requiredPostLossMarketAgreement(0), 2);
});

test('one loss requires two distinct markets agreeing on the exact contract direction', () => {
  const first = candidate('1HZ30V');
  assert.equal(hasPostLossMarketConsensus(first, [first], 1), false);
  assert.equal(hasPostLossMarketConsensus(first, [first, candidate('1HZ50V')], 1), true);
});

test('two or more consecutive losses require three distinct markets', () => {
  const first = candidate('1HZ30V');
  const two = [first, candidate('1HZ50V')];
  const three = [...two, candidate('1HZ90V')];
  assert.equal(hasPostLossMarketConsensus(first, two, 2), false);
  assert.equal(hasPostLossMarketConsensus(first, three, 2), true);
  assert.equal(hasPostLossMarketConsensus(first, three, 4), true);
});

test('different directions, barriers, durations, or contract types do not count as agreement', () => {
  const first = candidate('1HZ30V');
  const mismatched = [
    candidate('1HZ50V', 'Under'),
    { ...candidate('1HZ90V'), signal: { ...candidate('1HZ90V').signal, predictedDigit: 4 } }
  ];
  assert.equal(hasPostLossMarketConsensus(first, [first, ...mismatched], 1), false);
});
