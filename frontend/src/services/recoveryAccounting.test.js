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

test('recovery requirement above configured progression is rejected, never used to raise stake', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 1 };
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 1, martingaleFactor: 1.5, netProfitPerUnit: 0.5 });
  assert.equal(next.allowed, false);
  assert.equal(next.stake, null);
  assert.equal(next.requiredStake, 2);
  assert.equal(next.maximumStake, 1.5);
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
