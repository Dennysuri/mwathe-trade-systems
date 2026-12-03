import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAdaptiveStrategyStatus,
  recordAdaptiveOutcome,
  adaptiveStrategyKey
} from './adaptiveTradingIntelligence.js';

function installStorage() {
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
}

test('loss history is diagnostic and does not impose fixed cooldowns or score gates', () => {
  installStorage();
  const signal = { tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over',
    predictedDigit: 3, timeframeUnit: 'Ticks', duration: 1, setupScore: 72 };
  recordAdaptiveOutcome(signal, { profit: -1, stake: 1, score: 72, now: 1_000_000 });
  const sameScore = getAdaptiveStrategyStatus(signal, 1_001_000, 72);
  assert.equal(sameScore.consecutiveLosses, 1);
  assert.equal(sameScore.blocked, false);
  assert.equal(sameScore.qualityBlocked, false);
});

test('multiple consecutive losses remain visible but do not create a hard-coded entry pause', () => {
  installStorage();
  const signal = { tradeType: 'Digits', subTradeType: 'Even/Odd', option: 'Odd',
    timeframeUnit: 'Ticks', duration: 1, setupScore: 80 };
  recordAdaptiveOutcome(signal, { profit: -1, stake: 1, score: 80, now: 2_000_000 });
  recordAdaptiveOutcome(signal, { profit: -1, stake: 2, score: 81, now: 2_001_000 });
  const status = getAdaptiveStrategyStatus(signal, 2_002_000, 90);
  assert.equal(status.consecutiveLosses, 2);
  assert.equal(status.blocked, false);
});

test('Over/Under barriers remain isolated in adaptive strategy history', () => {
  const over3 = { tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over', predictedDigit: 3, timeframeUnit: 'Ticks', duration: 1 };
  const over6 = { ...over3, predictedDigit: 6 };
  assert.notEqual(adaptiveStrategyKey(over3), adaptiveStrategyKey(over6));
});
