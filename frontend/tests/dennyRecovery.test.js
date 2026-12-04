import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDennyRecoveryStake } from '../src/services/tradingCore.js';

test('configured 1.5x martingale compounds after consecutive losses', () => {
  const first = calculateDennyRecoveryStake({ baseStake: 1, currentStake: 1, martingaleFactor: 1.5, sessionPL: -1, profit: -1 });
  assert.equal(first.nextStake, 1.5);
  const second = calculateDennyRecoveryStake({ baseStake: 1, currentStake: first.nextStake, martingaleFactor: 1.5, sessionPL: -2.5, profit: -1.5 });
  assert.equal(second.nextStake, 2.25);
});

test('partial winning trade reduces deficit but does not reset recovery stake', () => {
  const partial = calculateDennyRecoveryStake({ baseStake: 1, currentStake: 1.5, martingaleFactor: 1.5, sessionPL: -0.46, profit: 0.54 });
  assert.equal(partial.recoveryDeficit, 0.46);
  assert.equal(partial.nextStake, 1.5);
  assert.equal(partial.recovered, false);
});

test('base stake is restored only after cumulative session deficit is cleared', () => {
  const recovered = calculateDennyRecoveryStake({ baseStake: 1, currentStake: 2.25, martingaleFactor: 1.5, sessionPL: 0.01, profit: 0.67 });
  assert.equal(recovered.nextStake, 1);
  assert.equal(recovered.recovered, true);
});

test('configured multiplier is respected subject to the existing three-times base cap', () => {
  const capped = calculateDennyRecoveryStake({ baseStake: 1, currentStake: 2.25, martingaleFactor: 1.5, sessionPL: -4, profit: -2.25 });
  assert.equal(capped.nextStake, 3);
  assert.equal(capped.cap, 3);
});

test('recovery remains active through a win followed by another loss', () => {
  const afterPartialWin = calculateDennyRecoveryStake({ baseStake: 1, currentStake: 1.5, martingaleFactor: 1.5, sessionPL: -0.2, profit: 0.8 });
  const afterNextLoss = calculateDennyRecoveryStake({ baseStake: 1, currentStake: afterPartialWin.nextStake, martingaleFactor: 1.5, sessionPL: -1.7, profit: -1.5 });
  assert.equal(afterPartialWin.nextStake, 1.5);
  assert.equal(afterNextLoss.nextStake, 2.25);
});
