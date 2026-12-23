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
  const next = nextRecoveryStake(ledger, { baseStake: 1, martingaleFactor: 2, netProfitPerUnit: 0.9 });
  assert.equal(next.allowed, true);
  assert.equal(next.stake, 2);
});

test('base stake is restored only when cumulative ideal profit is recovered', () => {
  let ledger = createRecoveryLedger(1);
  ledger = recordRecoveryOutcome(ledger, { profit: -1, baseStakeWinProfit: 0.9 });
  ledger = recordRecoveryOutcome(ledger, { profit: 1.9, baseStakeWinProfit: 0.9 });
  ledger = recordRecoveryOutcome(ledger, { profit: 1.8, baseStakeWinProfit: 0.9 });
  assert.equal(ledger.deficit, 0);
  const next = nextRecoveryStake(ledger, { baseStake: 1, martingaleFactor: 2, netProfitPerUnit: 0.9 });
  assert.equal(next.recovered, true);
  assert.equal(next.stake, 1);
});

test('configured martingale is the strict progression ceiling', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 0.5 };
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 1, martingaleFactor: 1.5, netProfitPerUnit: 0.5 });
  assert.equal(next.allowed, true);
  assert.equal(next.stake, 1.5);
  assert.equal(next.maximumStake, 1.5);
});

test('recovery continues at the configured progression when one win cannot clear the full deficit', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 1 };
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 1, martingaleFactor: 1.5, netProfitPerUnit: 0.5 });
  assert.equal(next.allowed, true);
  assert.equal(next.stake, 1.5);
  assert.equal(next.requiredStake, 2);
  assert.equal(next.maximumStake, 1.5);
  assert.equal(next.fullRecoveryPossible, false);
});

test('martingale compounds from the previously executed stake', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 0.5 };
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 1.5, martingaleFactor: 1.5, netProfitPerUnit: 0.25 });
  assert.equal(next.allowed, true);
  assert.equal(next.stake, 2.25);
});

test('recovery refuses non-positive quoted returns', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 1 };
  const next = nextRecoveryStake(ledger, { baseStake: 1, martingaleFactor: 2, netProfitPerUnit: 0 });
  assert.equal(next.allowed, false);
});

// A recovery win is compared with the base-stake ideal for that trade as well.
test('partial recovery win reduces the deficit and keeps the next capped progression active', () => {
  let ledger = createRecoveryLedger(1);
  ledger = recordRecoveryOutcome(ledger, { profit: -1, baseStakeWinProfit: 0.56 });
  const firstRecovery = nextRecoveryStake(ledger, {
    baseStake: 1, currentStake: 1, martingaleFactor: 1.5, netProfitPerUnit: 0.56
  });
  assert.equal(firstRecovery.allowed, true);
  assert.equal(firstRecovery.stake, 1.5);
  assert.equal(firstRecovery.fullRecoveryPossible, false);
  ledger = recordRecoveryOutcome(ledger, { profit: 0.84, baseStakeWinProfit: 0.56 });
  assert.equal(ledger.deficit, 1.28);
  const next = nextRecoveryStake(ledger, {
    baseStake: 1, currentStake: 1.5, martingaleFactor: 1.5, netProfitPerUnit: 0.56
  });
  assert.equal(next.allowed, true);
  assert.equal(next.stake, 2.25);
  assert.equal(next.maximumStake, 2.25);
});
