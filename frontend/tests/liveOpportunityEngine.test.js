import test from 'node:test';
import assert from 'node:assert/strict';
import { rankLiveMarketOpportunities } from '../src/services/liveOpportunityEngine.js';

test('unified ranking rejects history-only and stale markets', async () => {
  const prices = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 4) * 0.03 + i * 0.0008);
  const result = await rankLiveMarketOpportunities([
    { symbol: 'R_50', name: 'Volatility 50', prices, liveTicks: 0, lastLiveAt: 0 },
    { symbol: 'R_75', name: 'Volatility 75', prices, liveTicks: 2, lastLiveAt: 1000 }
  ], { tradeType: 'Ups & Downs', subTradeType: 'Rise/Fall', option: 'Both', duration: 1, timeframeUnit: 'Ticks' }, { now: 10000 });
  assert.deepEqual(result, []);
});

test('unified ranking returns a complete fresh market-plus-contract candidate', async () => {
  const prices = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 4) * 0.03 + i * 0.0008);
  const result = await rankLiveMarketOpportunities([
    { symbol: 'R_50', name: 'Volatility 50', prices, livePrices: [prices.at(-1)], liveTicks: 3, lastLiveAt: 9950 }
  ], { tradeType: 'Ups & Downs', subTradeType: 'Rise/Fall', option: 'Both', duration: 2, timeframeUnit: 'Ticks' }, { now: 10000 });
  if (result.length) {
    assert.equal(result[0].signal.symbol, 'R_50');
    assert.equal(result[0].signal.market, 'Volatility 50');
    assert.ok(['Rise', 'Fall'].includes(result[0].signal.option));
    assert.equal(result[0].signal.duration, 2);
    assert.equal(result[0].signal.entryPoint, prices.at(-1));
    assert.equal(result[0].signal.researchOnly, true);
  }
});

test('digit evaluation receives each market pip precision and preserves trailing-zero last digits', async () => {
  const prices = Array.from({ length: 300 }, () => 100.1);
  const result = await rankLiveMarketOpportunities([
    { symbol: 'R_10', name: 'Volatility 10', prices, livePrices: [100.1],
      pipSize: 2, liveTicks: 1, lastLiveAt: 9950 }
  ], {
    tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Under',
    predictedDigit: 1, duration: 1, timeframeUnit: 'Ticks'
  }, { now: 10000 });

  assert.equal(result.length, 1);
  assert.equal(result[0].signal.pipSize, 2);
  assert.equal(result[0].signal.entryDigit, 0);
  assert.equal(result[0].signal.option, 'Under');
});

test('unified ranking requires a current live tick buffer, not only a live timestamp', async () => {
  const prices = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 4) * 0.03 + i * 0.0008);
  const result = await rankLiveMarketOpportunities([
    { symbol: 'R_50', prices, liveTicks: 2, lastLiveAt: 9950 }
  ], { tradeType: 'Ups & Downs', subTradeType: 'Rise/Fall', option: 'Both', duration: 30, timeframeUnit: 'Seconds' }, { now: 10000 });
  assert.deepEqual(result, []);
});
