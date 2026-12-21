import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRecoveryLedger,
  nextRecoveryStake,
  recordRecoveryOutcome
} from './recoveryAccounting.js';

test('cumulative recovery remains active after a win that does not close the gap', () => {
  let ledger = createRecoveryLedger(1);
  ledger = recordRecoveryOutcome(ledger, { profit: -1, baseStakeWinProfit: 0.9 });
  assert.equal(ledger.deficit, 1.9);
  ledger = recordRecoveryOutcome(ledger, { profit: 1.9, baseStakeWinProfit: 0.9 });
  assert.equal(ledger.actualProfit, 0.9);
  assert.equal(ledger.idealProfit, 1.8);
  assert.equal(ledger.deficit, 0.9);
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 1.5, martingaleFactor: 1.5, netProfitPerUnit: 0.9 });
  assert.equal(next.allowed, true);
  assert.equal(next.stake, 1.5, 'a partial recovery win retains the current recovery stake');
});

test('base stake is restored only when cumulative ideal profit is recovered', () => {
  let ledger = createRecoveryLedger(1);
  ledger = recordRecoveryOutcome(ledger, { profit: -1, baseStakeWinProfit: 0.9 });
  ledger = recordRecoveryOutcome(ledger, { profit: 1.9, baseStakeWinProfit: 0.9 });
  ledger = recordRecoveryOutcome(ledger, { profit: 1.8, baseStakeWinProfit: 0.9 });
  assert.equal(ledger.deficit, 0);
  const next = nextRecoveryStake(ledger, { baseStake: 1, martingaleFactor: 1.5, netProfitPerUnit: 0.9 });
  assert.equal(next.recovered, true);
  assert.equal(next.stake, 1);
});

test('the configured multiplier controls each consecutive-loss step and the hard 3x cap', () => {
  let ledger = createRecoveryLedger(1);
  let stake = 1;
  ledger = recordRecoveryOutcome(ledger, { profit: -1, baseStakeWinProfit: 0.56 });
  let next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: stake, martingaleFactor: 1.5, netProfitPerUnit: 0.56 });
  assert.equal(next.stake, 1.5);
  stake = next.stake;

  ledger = recordRecoveryOutcome(ledger, { profit: -1.5, baseStakeWinProfit: 0.56 });
  next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: stake, martingaleFactor: 1.5, netProfitPerUnit: 0.56 });
  assert.equal(next.stake, 2.25);
  stake = next.stake;

  ledger = recordRecoveryOutcome(ledger, { profit: -2.25, baseStakeWinProfit: 0.56 });
  next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: stake, martingaleFactor: 1.5, netProfitPerUnit: 0.56 });
  assert.equal(next.stake, 3);
  stake = next.stake;

  ledger = recordRecoveryOutcome(ledger, { profit: -3, baseStakeWinProfit: 0.56 });
  next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: stake, martingaleFactor: 1.5, netProfitPerUnit: 0.56 });
  assert.equal(next.allowed, false);
  assert.match(next.reason, /3x recovery ceiling/i);
});

test('quote-derived full-recovery amount is diagnostic and cannot override configured progression', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 5, lastProfit: -1 };
  const next = nextRecoveryStake(ledger, {
    baseStake: 1, currentStake: 1, martingaleFactor: 1.5, netProfitPerUnit: 0.5
  });
  assert.equal(next.requiredStake, 10);
  assert.equal(next.stake, 1.5);
});

test('recovery refuses non-positive quoted returns', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 1, lastProfit: -1 };
  const next = nextRecoveryStake(ledger, { baseStake: 1, martingaleFactor: 1.5, netProfitPerUnit: 0 });
  assert.equal(next.allowed, false);
});
