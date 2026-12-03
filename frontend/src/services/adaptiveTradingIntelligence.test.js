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

test('a loss keeps its existing 45-second cooldown and then requires a strictly stronger setup', () => {
  installStorage();
  const signal = { tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over',
    predictedDigit: 3, timeframeUnit: 'Ticks', duration: 1, setupScore: 72 };
  const settledAt = 1_000_000;
  recordAdaptiveOutcome(signal, { profit: -1, stake: 1, score: 72, now: settledAt });
  const duringCooldown = getAdaptiveStrategyStatus(signal, settledAt + 44_000, 90);
  assert.equal(duringCooldown.blocked, true);
  assert.equal(duringCooldown.blockedUntil, settledAt + 45_000);
  const unchangedScore = getAdaptiveStrategyStatus(signal, settledAt + 46_000, 72);
  assert.equal(unchangedScore.blocked, true);
  assert.equal(unchangedScore.qualityBlocked, true);
  const strongerScore = getAdaptiveStrategyStatus(signal, settledAt + 46_000, 73);
  assert.equal(strongerScore.blocked, false);
});

test('two consecutive losses retain the existing five-minute cooldown', () => {
  installStorage();
  const signal = { tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over',
    predictedDigit: 5, timeframeUnit: 'Ticks', duration: 1, setupScore: 80 };
  const first = 2_000_000;
  recordAdaptiveOutcome(signal, { profit: -1, stake: 1, score: 80, now: first });
  recordAdaptiveOutcome(signal, { profit: -1, stake: 1, score: 81, now: first + 60_000 });
  const status = getAdaptiveStrategyStatus(signal, first + 61_000, 90);
  assert.equal(status.consecutiveLosses, 2);
  assert.equal(status.blocked, true);
  assert.equal(status.blockedUntil, first + 60_000 + 5 * 60_000);
});

test('Over/Under barriers remain isolated in adaptive strategy history', () => {
  const over3 = { tradeType: 'Digits', subTradeType: 'Over/Under', option: 'Over', predictedDigit: 3, timeframeUnit: 'Ticks', duration: 1 };
  const over6 = { ...over3, predictedDigit: 6 };
  assert.notEqual(adaptiveStrategyKey(over3), adaptiveStrategyKey(over6));
});
