import test from 'node:test';
import assert from 'node:assert/strict';
import { getMarketBehaviorProfile, isMarketFresh, recordMarketTick, resetMarketBehaviorProfiles, seedMarketHistory } from '../src/services/marketBehaviorIntelligence.js';

test('market profiles remain independent and learn cadence from their own live ticks', () => {
  resetMarketBehaviorProfiles();
  seedMarketHistory('R_10', [100.01, 100.02, 100.03]);
  seedMarketHistory('1HZ100V', [200.01, 200.08, 200.02]);
  recordMarketTick('R_10', 100.04, 1000, 2);
  recordMarketTick('R_10', 100.05, 2000, 2);
  recordMarketTick('1HZ100V', 200.03, 1500, 2);
  recordMarketTick('1HZ100V', 200.04, 6500, 2);
  const fast = getMarketBehaviorProfile('R_10', 2200);
  const slow = getMarketBehaviorProfile('1HZ100V', 7000);
  assert.equal(fast.medianTickIntervalMs, 1000);
  assert.equal(slow.medianTickIntervalMs, 5000);
  assert.notEqual(fast.freshnessWindowMs, slow.freshnessWindowMs);
  assert.equal(fast.observations, 5);
  assert.equal(slow.observations, 5);
});

test('market freshness is based on that market cadence rather than a shared fixed timeout', () => {
  resetMarketBehaviorProfiles();
  recordMarketTick('FAST', 100.01, 1000, 2);
  recordMarketTick('FAST', 100.02, 2000, 2);
  recordMarketTick('SLOW', 200.01, 1000, 2);
  recordMarketTick('SLOW', 200.02, 6000, 2);
  assert.equal(isMarketFresh('FAST', 5000), true);
  assert.equal(isMarketFresh('SLOW', 12000), true);
  assert.equal(isMarketFresh('SLOW', 25000), false);
});

test('historical seeding supplies distribution observations without inventing live freshness', () => {
  resetMarketBehaviorProfiles();
  seedMarketHistory('R_25', [100.01, 100.02, 100.03, 100.04], 2);
  const profile = getMarketBehaviorProfile('R_25', 10000);
  assert.equal(profile.observations, 4);
  assert.equal(profile.liveTicks, 0);
  assert.equal(profile.fresh, false);
  assert.equal(profile.digitDistribution.reduce((sum, value) => sum + value, 0), 1);
  assert.equal(profile.digitDistribution[1], 0.25);
  assert.equal(profile.digitDistribution[4], 0.25);
});
