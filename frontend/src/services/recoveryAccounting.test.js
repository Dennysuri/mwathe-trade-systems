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

test('recovery sizes beyond the former 3x ceiling and leaves affordability to account risk controls', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 5 };
  const next = nextRecoveryStake(ledger, { baseStake: 1, martingaleFactor: 2, netProfitPerUnit: 0.5 });
  assert.equal(next.allowed, true);
  assert.equal(next.requiredStake, 10);
  assert.equal(next.stake, 10);
});

test('martingale progression compounds from the current stake after a partial recovery win', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 0.5 };
  const next = nextRecoveryStake(ledger, { baseStake: 1, currentStake: 2, martingaleFactor: 1.5, netProfitPerUnit: 0.8 });
  assert.equal(next.allowed, true);
  assert.equal(next.stake, 3);
});

test('recovery refuses non-positive quoted returns', () => {
  const ledger = { ...createRecoveryLedger(1), deficit: 1 };
  const next = nextRecoveryStake(ledger, { baseStake: 1, martingaleFactor: 2, netProfitPerUnit: 0 });
  assert.equal(next.allowed, false);
});
