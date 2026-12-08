import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateOverExecutionEvidence } from '../src/services/overExecutionGate.js';

const strongEvidence = {
  outOfSampleTrades: 300,
  outOfSampleEffectiveTrades: 250,
  outOfSampleWinRate: 0.96,
  outOfSampleLowerBound: 0.92
};

test('Over execution requires strong unseen outcomes and quote-adjusted confidence', () => {
  const result = evaluateOverExecutionEvidence(strongEvidence, { ask_price: 0.1, payout: 0.2 });
  assert.equal(result.allowed, true);
  assert.ok(result.lowerBound > result.requiredLowerBound);
});

test('Over execution rejects a quote whose break-even plus margin exceeds holdout confidence', () => {
  const result = evaluateOverExecutionEvidence(strongEvidence, { ask_price: 0.92, payout: 1 });
  assert.equal(result.allowed, false);
  assert.equal(result.breakEvenRate, 0.92);
});

test('Over execution rejects insufficient effective holdout evidence', () => {
  const result = evaluateOverExecutionEvidence({
    ...strongEvidence,
    outOfSampleTrades: 40,
    outOfSampleEffectiveTrades: 40
  }, { ask_price: 0.1, payout: 0.2 });
  assert.equal(result.allowed, false);
  assert.match(result.reason, /Insufficient independent holdout trades/);
});

test('Over execution rejects a holdout that misses the 90% target', () => {
  const result = evaluateOverExecutionEvidence({
    ...strongEvidence,
    outOfSampleWinRate: 0.90,
    outOfSampleLowerBound: 0.84
  }, { ask_price: 0.1, payout: 0.2 });
  assert.equal(result.allowed, false);
});
